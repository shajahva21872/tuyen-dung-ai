import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import staticFiles from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Config } from './config';
import { ApiError, activeJob, audit, id, lockOrg, managers, operators, passwordHash, passwordMatches, redact, required, role, ROLES, secret, sha, text, type User } from './core';
import type { Database } from './db';
import { conversation, enqueue, eventSchema, ingest, invalidateConversation, saveJob, takeConversation, transitionJob } from './domain';
import { metaRoutes } from './facebook';
import { operationRoutes, params } from './operations';
import { reporting } from './reports';
import { openapi } from './openapi';

const REF = z.string().min(1).max(100);
const fakePasswordHash = passwordHash(secret());
const SESSION = 'td_session';
const routesWithRaw = '/api/webhooks/facebook';

export async function createApi(db: Database, cfg: Config, workerStatus?: () => unknown, wake?: () => void) {
  const app = Fastify({ logger: false, bodyLimit: 3_000_000, requestTimeout: 20_000 });
  await app.register(cookie);
  if (wake) app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 300 && ['POST','PATCH','PUT','DELETE'].includes(request.method)) wake();
  });
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, buffer, done) => {
    try {
      const raw = buffer as Buffer;
      if (request.url.split('?')[0] === routesWithRaw) (request as FastifyRequest & { rawPayload?: Buffer }).rawPayload = raw;
      const parsed = app.getDefaultJsonParser('error', 'error')(request, raw.toString('utf8'), done);
      return parsed;
    } catch (error) { done(error as Error); }
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    if (['GET','HEAD','OPTIONS'].includes(request.method) || request.url.split('?')[0] === routesWithRaw) return;
    if (request.headers['x-recruitment-request'] !== '1' || request.headers['sec-fetch-site'] === 'cross-site'
      || (cfg.origin && request.headers.origin && request.headers.origin !== cfg.origin)) {
      throw new ApiError(403, 'Yêu cầu không hợp lệ.');
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    const err = error as Error & { code?: string; statusCode?: number };
    if (error instanceof ApiError) return reply.code(error.status).send({ error: error.message });
    if (error instanceof z.ZodError) return reply.code(400).send({ error: error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.', fields: error.issues.map((item) => item.path.join('.')) });
    if (err.code === '23505') return reply.code(409).send({ error: 'Dữ liệu hoặc mã đã tồn tại.' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'Không thể xử lý yêu cầu.' });
    console.error('request_failed', err.name, err.code ?? 'INTERNAL');
    return reply.code(500).send({ error: 'Có lỗi hệ thống. Vui lòng thử lại.' });
  });

  async function auth(request: FastifyRequest): Promise<User> {
    const token = request.cookies[SESSION];
    if (!token) throw new ApiError(401, 'Vui lòng đăng nhập.');
    const user = await db.one<User>(`SELECT m.id,m.org_id,m.name,m.role,o.name AS org_name FROM sessions s
      JOIN members m ON m.org_id=s.org_id AND m.id=s.member_id JOIN organizations o ON o.id=m.org_id
      WHERE s.token_hash=$1 AND s.expires_at>now()`, [sha(token)]);
    if (!user) throw new ApiError(401, 'Phiên đăng nhập đã hết hạn.');
    return user;
  }
  const loginLimits = new Map<string, { count: number; until: number }>();
  app.get('/api/config', async () => ({ demo: cfg.demo, facebook: cfg.externalEnabled, worker: cfg.inlineWorker ? 'INLINE' : 'SEPARATE' }));
  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/ready', async (_request, reply) => {
    try { await db.one('SELECT 1'); } catch { return reply.code(503).send({ ok: false, database: false }); }
    const worker = workerStatus?.() as { healthy?: boolean } | undefined;
    if (worker?.healthy === false) return reply.code(503).send({ ok: false, database: true, worker });
    if (!cfg.inlineWorker) {
      const remote = await db.one("SELECT checked_at,healthy FROM worker_heartbeat WHERE name='outbox' AND checked_at>now()-interval '30 seconds'");
      if (!remote?.healthy) return reply.code(503).send({ ok: false, database: true, worker: 'UNAVAILABLE' });
      return { ok: true, database: true, worker: remote };
    }
    return { ok: true, database: true, worker: worker ?? 'INLINE' };
  });
  app.get('/api/openapi.json', async () => openapi());
  app.post('/api/login', async (request, reply) => {
    const data = z.object({ org: text(80), email: z.email().max(200), password: z.string().min(1).max(128) }).parse(request.body);
    const ip = request.ip;
    const now = Date.now();
    for (const [key, limit] of loginLimits) if (limit.until < now) loginLimits.delete(key);
    const key = ip + ':' + sha(data.org.toLowerCase() + ':' + data.email.toLowerCase());
    for (const bucket of [ip, key]) {
      const limit = loginLimits.get(bucket) ?? { count: 0, until: now + 10 * 60_000 };
      if (limit.count >= (bucket === ip ? 60 : 10)) throw new ApiError(429, 'Quá nhiều lần đăng nhập. Hãy thử lại sau.');
      limit.count++;
      loginLimits.set(bucket, limit);
    }
    const row = await db.one(`SELECT m.*,o.name AS org_name FROM members m JOIN organizations o ON o.id=m.org_id
      WHERE o.slug=$1 AND m.email=$2`, [data.org.toLowerCase(), data.email.toLowerCase()]);
    if (!passwordMatches(data.password, row?.password_hash ?? fakePasswordHash) || !row) throw new ApiError(401, 'Mã tổ chức, email hoặc mật khẩu chưa đúng.');
    const token = secret();
    await db.transaction(async (q) => {
      if (request.cookies[SESSION]) await q.rows('DELETE FROM sessions WHERE token_hash=$1', [sha(request.cookies[SESSION]!)]);
      await q.rows("INSERT INTO sessions(token_hash,org_id,member_id,expires_at) VALUES($1,$2,$3,now()+interval '10 hours')", [sha(token), row.org_id, row.id]);
      await audit(q, row.org_id, row.id, 'SESSION_LOGIN');
    });
    loginLimits.delete(key);
    reply.setCookie(SESSION, token, { path: '/', httpOnly: true, secure: cfg.secure, sameSite: 'lax', maxAge: 36000 });
    return { id: row.id, name: row.name, role: row.role, org_id: row.org_id, org_name: row.org_name };
  });
  app.post('/api/logout', async (request, reply) => {
    if (request.cookies[SESSION]) await db.rows('DELETE FROM sessions WHERE token_hash=$1', [sha(request.cookies[SESSION]!)]);
    reply.clearCookie(SESSION, { path: '/' });
    return { ok: true };
  });
  app.get('/api/session', auth);

  app.get('/api/jobs', async (request) => {
    const user = await auth(request);
    return db.rows(`SELECT j.*,CASE WHEN j.status='ACTIVE' AND v.valid_until<=now() THEN 'EXPIRED' ELSE j.status END AS status,
      v.facts,v.state,v.valid_from,v.valid_until,v.approved_by,v.approved_at FROM jobs j JOIN job_versions v
      ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=CASE WHEN $2='RECRUITER' THEN j.active_version ELSE j.latest_version END
      WHERE j.org_id=$1 AND ($2<>'RECRUITER' OR (j.status='ACTIVE' AND v.valid_from<=now() AND v.valid_until>now())) ORDER BY j.created_at DESC`, [user.org_id, user.role]);
  });
  app.get('/api/jobs/:id/versions', async (request) => {
    const user = await auth(request);
    managers(user);
    const key = params(request);
    required(await db.one('SELECT id FROM jobs WHERE org_id=$1 AND id=$2', [user.org_id, key]));
    return db.rows('SELECT version,facts,state,valid_from,valid_until,approved_at,approved_by FROM job_versions WHERE org_id=$1 AND job_id=$2 ORDER BY version DESC', [user.org_id, key]);
  });
  app.post('/api/jobs', async (request) => saveJob(db, await auth(request), request.body as never));
  app.put('/api/jobs/:id', async (request) => saveJob(db, await auth(request), request.body as never, params(request)));
  app.post('/api/jobs/:id/transition', async (request) => {
    const input = z.object({ action: z.enum(['submit','approve','close','pause','resume']), version: z.number().int().min(1) }).parse(request.body);
    return transitionJob(db, await auth(request), params(request), input.action, input.version);
  });

  app.get('/api/inbox', async (request) => {
    const user = await auth(request);
    operators(user);
    const filter = z.object({ q: z.string().max(120).optional(), kind: z.enum(['MESSAGE','COMMENT']).optional(),
      job: REF.optional(), assignee: REF.optional(), unread: z.enum(['true','false']).optional(), status: z.enum(['BOT_ACTIVE','HANDOFF_PENDING','HUMAN_ACTIVE','PAUSED','CLOSED']).optional(),
    }).parse(request.query);
    return db.rows(`SELECT t.id,t.kind,t.snippet,t.unread,t.updated_at,t.status,t.assignee_id,t.application_id,t.owner_id,
      c.name,c.phone,p.provider,p.name AS page_name,v.facts->>'title' AS job_title,m.name AS assignee_name
      FROM conversations t JOIN candidates c ON c.org_id=t.org_id AND c.id=t.candidate_id
      JOIN connections p ON p.org_id=t.org_id AND p.id=t.connection_id
      LEFT JOIN jobs j ON j.org_id=t.org_id AND j.id=t.job_id
      LEFT JOIN job_versions v ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.latest_version
      LEFT JOIN members m ON m.org_id=t.org_id AND m.id=t.assignee_id
      WHERE t.org_id=$1 AND ($2<>'RECRUITER' OR t.assignee_id=$3)
      AND ($4::text IS NULL OR position(lower($4) IN lower(c.name||' '||t.snippet))>0)
      AND ($5::text IS NULL OR t.kind=$5) AND ($6::text IS NULL OR t.job_id=$6)
      AND ($7::text IS NULL OR t.assignee_id=$7) AND ($8::boolean IS NULL OR t.unread=$8)
      AND ($9::text IS NULL OR t.status=$9) ORDER BY t.updated_at DESC LIMIT 200`,
      [user.org_id, user.role, user.id, filter.q ?? null, filter.kind ?? null, filter.job ?? null, filter.assignee ?? null, filter.unread ?? null, filter.status ?? null]);
  });
  app.get('/api/conversations/:id', async (request) => {
    const user = await auth(request);
    operators(user);
    const org = user.org_id;
    // Lock reads against reassignment so the visibility check covers the entire response.
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const thread = await conversation(q, user, params(request));
      const profile = await q.one('SELECT id,name,phone,area,start_day,desired_shift,housing,opted_out_at,redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [org, thread.candidate_id]);
      const messages = await q.rows(`SELECT id,direction,actor,body,demo,event_at,facts FROM
        (SELECT * FROM messages WHERE org_id=$1 AND conversation_id=$2 ORDER BY event_at DESC LIMIT 150) m ORDER BY event_at`, [org, thread.id]);
      const actions = await q.rows(`SELECT id,status,reason,policy_version,actor,created_at,
        CASE WHEN status='DRAFT' THEN payload->>'reply_text' END AS draft
        FROM outbox WHERE org_id=$1 AND conversation_id=$2 AND type='SEND' ORDER BY created_at DESC LIMIT 12`, [org, thread.id]);
      const job = await activeJob(q, org, thread.job_id);
      const connection = await q.one('SELECT name,provider,mode,status FROM connections WHERE org_id=$1 AND id=$2', [org, thread.connection_id]);
      const { recipient: _recipient, thread_key: _threadKey, last_interaction_event: _event, ...visible } = thread;
      return { ...visible, profile, messages, actions, job, connection };
    });
  });
  app.post('/api/conversations/:id/action', async (request) => {
    const data = z.object({ action: z.enum(['takeover','resume','pause','read','close']) }).parse(request.body);
    return takeConversation(db, await auth(request), params(request), data.action);
  });
  app.post('/api/conversations/:id/send', async (request) => {
    const user = await auth(request);
    operators(user);
    const data = z.object({ text: text(1600), revision: z.number().int().nonnegative() }).parse(request.body);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      const thread = await conversation(q, user, params(request));
      if (thread.status !== 'HUMAN_ACTIVE' || thread.owner_id !== user.id || thread.revision !== data.revision) throw new ApiError(409, 'Hãy tiếp quản hội thoại và tải lại trước khi gửi.');
      const waiting = await q.one(`SELECT id FROM outbox WHERE org_id=$1 AND conversation_id=$2 AND status IN ('PENDING','SENDING')
        AND actor='HUMAN' AND revision=$3 AND payload->>'reply_text'=$4`, [user.org_id, thread.id, thread.revision, redact(data.text)]);
      if (waiting) return { id: waiting.id, status: 'PENDING' };
      const key = await enqueue(q, user.org_id, { type: 'SEND', connection: thread.connection_id, actor: 'HUMAN',
        conversation: thread.id, revision: thread.revision, payload: { reply_text: redact(data.text), user_id: user.id } });
      await audit(q, user.org_id, user.id, 'HUMAN_REPLY_QUEUED', thread.id, { action_id: key });
      return { id: key, status: 'PENDING' };
    });
  });
  app.post('/api/conversations/:id/approve-draft', async (request) => {
    const user = await auth(request);
    operators(user);
    const data = z.object({ action_id: REF }).parse(request.body);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      const thread = await conversation(q, user, params(request));
      const draft = required(await q.one("SELECT * FROM outbox WHERE org_id=$1 AND id=$2 AND conversation_id=$3 AND status='DRAFT'", [user.org_id, data.action_id, thread.id]));
      if (draft.revision !== thread.revision || thread.status !== 'BOT_ACTIVE') throw new ApiError(409, 'Bản nháp đã cũ.');
      await q.rows("UPDATE outbox SET status='PENDING',actor='REVIEWED',due_at=now(),payload=payload||jsonb_build_object('user_id',$3::text) WHERE org_id=$1 AND id=$2", [user.org_id, draft.id, user.id]);
      await audit(q, user.org_id, user.id, 'AI_DRAFT_APPROVED', thread.id, { action_id: draft.id });
      return { id: draft.id, status: 'PENDING' };
    });
  });

  app.get('/api/connections', async (request) => {
    const user = await auth(request);
    return db.rows(`SELECT id,provider,name,page_id,CASE WHEN status='CONNECTED' AND token_expires_at<=now() THEN 'TOKEN_EXPIRED'
      WHEN status='CONNECTED' AND blocked_until>now() THEN 'LIMITED' ELSE status END AS status,
      mode,stopped,publish_enabled,capabilities,blocked_until,last_error,token_expires_at
      FROM connections WHERE org_id=$1 ORDER BY name`, [user.org_id]);
  });
  app.patch('/api/connections/:id', async (request) => {
    const user = await auth(request);
    managers(user);
    const input = z.object({ mode: z.enum(['MANUAL','ASSISTED','AUTO']).optional(), stopped: z.boolean().optional(), publish_enabled: z.boolean().optional(),
      reset_demo: z.boolean().optional() }).strict().parse(request.body);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      const connection = required(await q.one('SELECT * FROM connections WHERE org_id=$1 AND id=$2', [user.org_id, params(request)]));
      if (input.reset_demo && (!cfg.demo || connection.provider !== 'DEMO')) throw new ApiError(403, 'Chỉ hỗ trợ kết nối mô phỏng.');
      await q.rows(`UPDATE connections SET mode=$3,stopped=$4,publish_enabled=$5,status=$6,last_error=$7,blocked_until=$8
        WHERE org_id=$1 AND id=$2`, [user.org_id, connection.id, input.mode ?? connection.mode, input.stopped ?? connection.stopped,
        input.publish_enabled ?? connection.publish_enabled, input.reset_demo ? 'CONNECTED' : connection.status,
        input.reset_demo ? null : connection.last_error, input.reset_demo ? null : connection.blocked_until]);
      if (input.stopped || input.mode === 'MANUAL' || (input.mode && input.mode !== connection.mode)) {
        const threads = await q.rows('SELECT id FROM conversations WHERE org_id=$1 AND connection_id=$2', [user.org_id, connection.id]);
        for (const thread of threads) await invalidateConversation(q, user.org_id, thread.id, 'PAGE_SETTINGS_CHANGED');
      }
      if (input.stopped || input.publish_enabled === false) {
        await q.rows("UPDATE outbox SET status='BLOCKED',reason='PAGE_STOPPED',finished_at=now() WHERE org_id=$1 AND connection_id=$2 AND type='PUBLISH' AND status='PENDING'", [user.org_id, connection.id]);
        await q.rows("UPDATE posts SET status='FAILED',reason='PAGE_STOPPED' WHERE org_id=$1 AND connection_id=$2 AND status='SCHEDULED'", [user.org_id, connection.id]);
      }
      await audit(q, user.org_id, user.id, 'CONNECTION_UPDATED', connection.id, input);
      return { ok: true };
    });
  });
  app.post('/api/demo/events', async (request) => {
    if (!cfg.demo) throw new ApiError(404, 'Simulator không khả dụng.');
    const user = await auth(request);
    managers(user);
    const input = z.object({ connection_id: REF, event: eventSchema.extend({ demo_conversation: REF.optional() }) }).parse(request.body);
    required(await db.one("SELECT id FROM connections WHERE org_id=$1 AND id=$2 AND provider='DEMO'", [user.org_id, input.connection_id]));
    let incoming = input.event;
    if (incoming.demo_conversation) {
      const current = required(await db.one(`SELECT t.*,i.external_id FROM conversations t JOIN identities i
        ON i.org_id=t.org_id AND i.connection_id=t.connection_id AND i.candidate_id=t.candidate_id
        WHERE t.org_id=$1 AND t.id=$2 AND t.connection_id=$3 LIMIT 1`, [user.org_id, incoming.demo_conversation, input.connection_id]));
      incoming = { ...incoming, external_user: current.external_id, thread_key: current.thread_key, job_id: current.job_id ?? undefined,
        kind: ['MESSAGE','COMMENT'].includes(incoming.kind) ? current.kind : incoming.kind };
    }
    return ingest(db, user.org_id, input.connection_id, incoming);
  });
  app.get('/api/team', async (request) => {
    const user = await auth(request);
    operators(user);
    return db.rows(`SELECT id,name,role,area,on_duty,last_assigned,CASE WHEN $2 IN ('OWNER','MANAGER') THEN email END AS email
      FROM members WHERE org_id=$1 ORDER BY name`, [user.org_id, user.role]);
  });
  app.post('/api/team', async (request) => {
    const user = await auth(request);
    role(user, 'OWNER');
    const input = z.object({ name: text(100), email: z.email(), password: z.string().min(12).max(128), role: z.enum(ROLES).exclude(['OWNER']),
      area: text(80).optional() }).parse(request.body);
    const key = id();
    await db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      await q.rows('INSERT INTO members(org_id,id,email,name,password_hash,role,area) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [user.org_id, key, input.email.toLowerCase(), input.name, passwordHash(input.password), input.role, input.area ?? null]);
      await audit(q, user.org_id, user.id, 'MEMBER_CREATED', key, { role: input.role });
    });
    return { id: key };
  });
  app.patch('/api/team/:id', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ on_duty: z.boolean(), area: text(80).nullable() }).strict().parse(request.body);
    const person = required(await db.one("UPDATE members SET on_duty=$3,area=$4 WHERE org_id=$1 AND id=$2 AND role='RECRUITER' RETURNING id", [user.org_id, params(request), data.on_duty, data.area]));
    await audit(db, user.org_id, user.id, 'RECRUITER_UPDATED', person.id);
    return { ok: true };
  });
  app.get('/api/settings', async (request) => {
    const user = await auth(request);
    managers(user);
    return required(await db.one('SELECT automation,retention_days,quiet_start,quiet_end,reply_at_night,ai_daily_budget FROM organizations WHERE id=$1', [user.org_id]));
  });
  app.patch('/api/settings', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ automation: z.boolean(), retention_days: z.number().int().min(30).max(730),
      quiet_start: z.number().int().min(0).max(23), quiet_end: z.number().int().min(0).max(23),
      reply_at_night: z.boolean(), ai_daily_budget: z.number().int().min(0).max(10000) }).strict().parse(request.body);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      await q.rows(`UPDATE organizations SET automation=$2,retention_days=$3,quiet_start=$4,quiet_end=$5,reply_at_night=$6,ai_daily_budget=$7 WHERE id=$1`,
        [user.org_id, data.automation, data.retention_days, data.quiet_start, data.quiet_end, data.reply_at_night, data.ai_daily_budget]);
      if (!data.automation) {
        await q.rows(`UPDATE outbox SET status='BLOCKED',reason='ORGANIZATION_STOPPED',finished_at=now() WHERE org_id=$1 AND status IN ('PENDING','DRAFT')
          AND actor NOT IN ('HUMAN','REVIEWED')`, [user.org_id]);
        await q.rows("UPDATE posts SET status='FAILED',reason='ORGANIZATION_STOPPED' WHERE org_id=$1 AND status='SCHEDULED'", [user.org_id]);
      }
      await audit(q, user.org_id, user.id, 'SETTINGS_UPDATED', undefined, { automation: data.automation, ai_daily_budget: data.ai_daily_budget });
      return { ok: true };
    });
  });
  app.get('/api/reports', async (request) => {
    const filter = z.object({ days: z.coerce.number().int().min(1).max(90).default(7), from: z.iso.date().optional(), until: z.iso.date().optional() }).parse(request.query);
    return reporting(db, await auth(request), filter.days, filter.from, filter.until);
  });
  app.get('/api/audit', async (request) => {
    const user = await auth(request);
    managers(user);
    return db.rows('SELECT seq,actor,action,resource_id,detail,created_at FROM audit WHERE org_id=$1 ORDER BY seq DESC LIMIT 200', [user.org_id]);
  });
  const streams = new Set<import('node:http').ServerResponse>();
  app.addHook('preClose', async () => { for (const stream of streams) stream.end(); });
  app.get('/api/events', async (request, reply) => {
    const user = await auth(request);
    operators(user);
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    streams.add(reply.raw);
    reply.raw.write('retry: 3500\n\n');
    let last: string | undefined;
    let busy = false;
    async function update() {
      if (busy || reply.raw.destroyed) return;
      busy = true;
      try {
        const current = await auth(request);
        if (current.role === 'VIEWER') { reply.raw.end(); return; }
        const row = await db.one('SELECT max(seq)::text AS revision FROM audit WHERE org_id=$1', [current.org_id]);
        // The signal carries zero resource identifiers or data. Protected reads still enforce assignment.
        if (last !== undefined && last !== row?.revision) reply.raw.write('event: refresh\ndata: {}\n\n');
        else reply.raw.write(': heartbeat\n\n');
        last = row?.revision ?? '0';
      } catch { reply.raw.end(); } finally { busy = false; }
    }
    const timer = setInterval(() => void update(), 2200);
    reply.raw.on('close', () => { streams.delete(reply.raw); clearInterval(timer); });
    void update();
  });

  operationRoutes(app, db, auth);
  metaRoutes(app, db, cfg, auth);
  if (cfg.staticRoot && existsSync(resolve(cfg.staticRoot, 'index.html'))) {
    await app.register(staticFiles, { root: resolve(cfg.staticRoot), prefix: '/', index: 'index.html' });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/') && request.headers.accept?.includes('text/html')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Không tìm thấy đường dẫn.' });
    });
  }
  return app;
}
