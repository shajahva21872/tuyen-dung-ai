import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Database, Query } from './db';
import { activeJob, ApiError, audit, FOLLOWUP_NOTICE, id, instant, lockOrg, managers, normalizePhone, operators, redact, required, STAGES, text, type User } from './core';
import { addTask, application, assign, assignmentChoice, conversation, enqueue, stage, stopContact } from './domain';
import { copyVariants } from './providers';

const managersAllowed = (user: User) => user.role === 'OWNER' || user.role === 'MANAGER';
type Authenticate = (request: FastifyRequest) => Promise<User>;
const ref = z.string().min(1).max(100);
export const params = (request: FastifyRequest) => z.object({ id: ref }).parse(request.params).id;
export function csvCell(value: unknown) {
  let data = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r\n]/.test(data)) data = "'" + data;
  return '"' + data.replaceAll('"', '""') + '"';
}
async function changeAppointment(db: Database, user: User, data: {
  app?: string; target?: string; slot?: string | null; status?: string; note?: string;
}) {
  operators(user);
  const org = user.org_id;
  return db.transaction(async (q) => {
    await lockOrg(q, org);
    const previous = data.target ? required(await q.one('SELECT * FROM appointments WHERE org_id=$1 AND id=$2', [org, data.target])) : undefined;
    const app = await application(q, user, previous?.application_id ?? data.app);
    const profile = required(await q.one('SELECT redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [org, app.candidate_id]));
    if (profile.redacted_at) throw new ApiError(409, 'Hồ sơ đã được xóa.');
    const key = data.target ?? id();
    const slotId = data.slot === undefined ? previous?.slot_id : data.slot;
    const slot = slotId ? required(await q.one('SELECT * FROM slots WHERE org_id=$1 AND id=$2 FOR UPDATE', [org, slotId])) : undefined;
    const status = data.status ?? (slot ? 'CONFIRMED' : 'PROPOSED');
    if (status === 'CONFIRMED') {
      if (!slot || new Date(slot.starts_at) <= new Date()) throw new ApiError(409, 'Chọn một khung giờ còn hiệu lực.');
      const full = await q.one("SELECT count(*)::int AS n FROM appointments WHERE org_id=$1 AND slot_id=$2 AND status='CONFIRMED' AND id<>$3", [org, slotId, key]);
      if (full!.n >= slot.capacity) throw new ApiError(409, 'Khung giờ đã đủ chỗ.');
      const overlap = await q.one(`SELECT 1 FROM appointments a JOIN applications ap ON ap.org_id=a.org_id AND ap.id=a.application_id
        WHERE a.org_id=$1 AND a.id<>$2 AND ap.candidate_id=$3 AND a.status='CONFIRMED' AND a.starts_at<$4 AND a.ends_at>$5`,
        [org, key, app.candidate_id, slot.ends_at, slot.starts_at]);
      if (overlap) throw new ApiError(409, 'Ứng viên đã có lịch trùng giờ.');
    }
    if (previous) {
      await q.rows('INSERT INTO appointment_history(org_id,appointment_id,previous) VALUES($1,$2,$3)',
        [org, key, JSON.stringify({ slot_id: previous.slot_id, starts_at: previous.starts_at, status: previous.status })]);
      await q.rows('UPDATE appointments SET slot_id=$3,starts_at=$4,ends_at=$5,status=$6,note=$7 WHERE org_id=$1 AND id=$2',
        [org, key, slotId ?? null, slot?.starts_at ?? null, slot?.ends_at ?? null, status, data.note ?? previous.note]);
      await q.rows("UPDATE tasks SET status='CANCELLED' WHERE org_id=$1 AND appointment_id=$2 AND status='OPEN'", [org, key]);
      await q.rows(`UPDATE outbox SET status='BLOCKED',reason='APPOINTMENT_CHANGED',finished_at=now()
        WHERE org_id=$1 AND actor='FOLLOWUP' AND payload->>'appointment_id'=$2 AND status='PENDING'`, [org, key]);
    } else {
      await q.rows('INSERT INTO appointments(org_id,id,application_id,slot_id,starts_at,ends_at,status,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [org, key, app.id, slotId ?? null, slot?.starts_at ?? null, slot?.ends_at ?? null, status, data.note ?? '']);
    }
    if (status === 'CONFIRMED') {
      if (['NEW','CONSULTING','CONTACT_REQUESTED','ASSIGNED','CONTACTED','APPOINTMENT'].includes(app.status)) await stage(q, org, app.id, 'APPOINTMENT');
      await addTask(q, org, app.id, 'Nhắc nội bộ trước lịch hẹn', 'APPOINTMENT', new Date(Math.max(Date.now(), new Date(slot!.starts_at).getTime() - 3_600_000)), 2, key);
    } else if (status === 'PROPOSED') {
      await addTask(q, org, app.id, 'Sắp xếp khung giờ với ứng viên', 'APPOINTMENT', new Date(), 1, key);
    }
    await audit(q, org, user.id, 'APPOINTMENT_' + status, key);
    return { id: key, status };
  });
}
export async function eraseCandidate(q: Query, org: string, key: string, actor: string) {
  await stopContact(q, org, key, actor);
  await q.rows("UPDATE candidates SET name='Hồ sơ đã xóa',phone=NULL,phone_original=NULL,area=NULL,start_day=NULL,desired_shift=NULL,housing=NULL,redacted_at=now() WHERE org_id=$1 AND id=$2", [org, key]);
  await q.rows('DELETE FROM consents WHERE org_id=$1 AND candidate_id=$2', [org, key]);
  await q.rows(`UPDATE messages SET body='[đã xóa]',external_id=NULL,facts='[]' WHERE org_id=$1 AND conversation_id IN
    (SELECT id FROM conversations WHERE org_id=$1 AND candidate_id=$2)`, [org, key]);
  await q.rows(`UPDATE outbox SET payload='{}' WHERE org_id=$1 AND conversation_id IN
    (SELECT id FROM conversations WHERE org_id=$1 AND candidate_id=$2)`, [org, key]);
  await q.rows(`UPDATE appointments SET note='' WHERE org_id=$1 AND application_id IN
    (SELECT id FROM applications WHERE org_id=$1 AND candidate_id=$2)`, [org, key]);
  await q.rows(`UPDATE conversations SET recipient='',snippet='[đã xóa]',status='CLOSED',owner_id=NULL,
    thread_key=id,last_interaction_event=NULL,consent_prompt_at=NULL WHERE org_id=$1 AND candidate_id=$2`, [org, key]);
  await q.rows('DELETE FROM identities WHERE org_id=$1 AND candidate_id=$2', [org, key]);
  await audit(q, org, actor, 'CANDIDATE_REDACTED', key);
}

export function operationRoutes(app: FastifyInstance, db: Database, auth: Authenticate) {
  app.get('/api/applications', async (request) => {
    const user = await auth(request);
    operators(user);
    return db.rows(`SELECT a.*,c.name,c.area,c.phone,c.opted_out_at,c.redacted_at,j.code,v.facts->>'title' AS job_title,m.name AS assignee_name,
      (SELECT id FROM conversations t WHERE t.org_id=a.org_id AND t.application_id=a.id ORDER BY updated_at DESC LIMIT 1) AS conversation_id
      FROM applications a JOIN candidates c ON c.org_id=a.org_id AND c.id=a.candidate_id
      LEFT JOIN jobs j ON j.org_id=a.org_id AND j.id=a.job_id LEFT JOIN job_versions v ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.latest_version
      LEFT JOIN members m ON m.org_id=a.org_id AND m.id=a.assignee_id
      WHERE a.org_id=$1 AND ($2<>'RECRUITER' OR a.assignee_id=$3) ORDER BY a.updated_at DESC LIMIT 300`, [user.org_id, user.role, user.id]);
  });
  app.get('/api/applications/:id', async (request) => {
    const user = await auth(request);
    operators(user);
    const row = await application(db, user, params(request));
    const profile = required(await db.one('SELECT id,name,phone,area,start_day,desired_shift,housing,opted_out_at,redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [user.org_id, row.candidate_id]));
    const consents = await db.rows('SELECT purpose,notice,granted_at,revoked_at,source_event FROM consents WHERE org_id=$1 AND candidate_id=$2 ORDER BY granted_at DESC', [user.org_id, row.candidate_id]);
    const history = await db.rows('SELECT status,changed_at FROM application_history WHERE org_id=$1 AND application_id=$2 ORDER BY changed_at DESC', [user.org_id, row.id]);
    const possibleDuplicates = managersAllowed(user) && profile.phone && !profile.redacted_at ? await db.rows(`SELECT id,name
      FROM candidates WHERE org_id=$1 AND id<>$2 AND phone=$3 AND redacted_at IS NULL ORDER BY created_at LIMIT 10`,
      [user.org_id, row.candidate_id, profile.phone]) : [];
    return { ...row, profile, consents, history, possible_duplicates: possibleDuplicates };
  });
  app.patch('/api/applications/:id', async (request) => {
    const user = await auth(request);
    operators(user);
    const update = z.object({ status: z.enum(STAGES).optional(), assignee_id: ref.nullable().optional(), auto_assign: z.boolean().optional(),
      name: text(100).optional(), area: text().nullable().optional(), start_day: z.iso.date().nullable().optional(),
      desired_shift: text(80).nullable().optional(), housing: z.boolean().nullable().optional(),
      phone: text(30).nullable().optional(), stop_contact: z.boolean().optional(), erase: z.boolean().optional(),
    }).strict().parse(request.body);
    const org = user.org_id;
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const current = await application(q, user, params(request));
      const profile = required(await q.one('SELECT * FROM candidates WHERE org_id=$1 AND id=$2', [org, current.candidate_id]));
      if (profile.redacted_at) throw new ApiError(409, 'Hồ sơ đã được xóa.');
      if (update.erase) {
        managers(user);
        await eraseCandidate(q, org, profile.id, user.id);
        return { ok: true };
      }
      if (update.stop_contact) await stopContact(q, org, profile.id, user.id);
      if (update.status) {
        if (['HIRED','STARTED'].includes(update.status)) managers(user);
        await stage(q, org, current.id, update.status);
        await audit(q, org, user.id, 'APPLICATION_STAGE_CHANGED', current.id, { from: current.status, to: update.status });
      }
      if (update.assignee_id !== undefined || update.auto_assign) {
        managers(user);
        const job = await activeJob(q, org, current.job_id);
        const next = update.auto_assign ? await assignmentChoice(q, org, profile.area ?? job?.facts.area ?? null, current.job_id) : update.assignee_id ?? null;
        await assign(q, org, current.id, next, user.id);
      }
      const fields = ['name','area','start_day','desired_shift','housing'] as const;
      const changed = fields.filter((field) => update[field] !== undefined);
      if (changed.length) {
        await q.rows('UPDATE candidates SET ' + changed.map((field, i) => field + '=$' + (i + 3)).join(',') + ' WHERE org_id=$1 AND id=$2',
          [org, profile.id, ...changed.map((field) => typeof update[field] === 'string' ? redact(update[field] as string) : update[field])]);
      }
      if (update.phone !== undefined) {
        const normalized = update.phone ? normalizePhone(update.phone) : null;
        if (update.phone && !normalized) throw new ApiError(400, 'Số điện thoại di động không hợp lệ.');
        if (normalized && (profile.opted_out_at || !await q.one("SELECT 1 FROM consents WHERE org_id=$1 AND candidate_id=$2 AND purpose='RECRUITING_CALL' AND revoked_at IS NULL", [org, profile.id]))) {
          throw new ApiError(409, 'Chưa có sự đồng ý gọi điện còn hiệu lực.');
        }
        await q.rows('UPDATE candidates SET phone=$3,phone_original=$4 WHERE org_id=$1 AND id=$2', [org, profile.id, normalized, update.phone]);
      }
      if (changed.length || update.phone !== undefined) await audit(q, org, user.id, 'CANDIDATE_UPDATED', profile.id, { fields: [...changed, ...(update.phone !== undefined ? ['phone'] : [])] });
      return { ok: true };
    });
  });
  app.post('/api/applications/:id/merge', async (request) => {
    const user = await auth(request);
    managers(user);
    const input = z.object({ source_candidate_id: ref, confirmed: z.literal(true) }).parse(request.body);
    const org = user.org_id;
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const targetApp = await application(q, user, params(request));
      const target = required(await q.one('SELECT * FROM candidates WHERE org_id=$1 AND id=$2 AND redacted_at IS NULL', [org, targetApp.candidate_id]));
      const source = required(await q.one('SELECT * FROM candidates WHERE org_id=$1 AND id=$2 AND redacted_at IS NULL', [org, input.source_candidate_id]));
      if (source.id === target.id || !target.phone || source.phone !== target.phone) throw new ApiError(409, 'Hai hồ sơ không còn phù hợp với đề xuất đang mở.');
      const conflict = await q.one(`SELECT 1 FROM appointments a JOIN applications ap ON ap.org_id=a.org_id AND ap.id=a.application_id
        JOIN appointments b ON b.org_id=a.org_id AND b.starts_at<a.ends_at AND b.ends_at>a.starts_at AND b.status='CONFIRMED'
        JOIN applications bp ON bp.org_id=b.org_id AND bp.id=b.application_id WHERE a.org_id=$1 AND ap.candidate_id=$2
        AND bp.candidate_id=$3 AND a.status='CONFIRMED' AND a.ends_at>now() AND b.ends_at>now()`, [org, target.id, source.id]);
      if (conflict) throw new ApiError(409, 'Hai hồ sơ có lịch hẹn trùng. Xử lý lịch trước khi hợp nhất.');
      await q.rows('UPDATE identities SET candidate_id=$3 WHERE org_id=$1 AND candidate_id=$2', [org, source.id, target.id]);
      await q.rows('UPDATE applications SET candidate_id=$3,updated_at=now() WHERE org_id=$1 AND candidate_id=$2', [org, source.id, target.id]);
      await q.rows('UPDATE consents SET candidate_id=$3 WHERE org_id=$1 AND candidate_id=$2', [org, source.id, target.id]);
      await q.rows('UPDATE conversations SET candidate_id=$3,revision=revision+1,updated_at=now() WHERE org_id=$1 AND candidate_id=$2', [org, source.id, target.id]);
      await q.rows(`UPDATE outbox SET status='BLOCKED',reason='CANDIDATE_MERGED',finished_at=now() WHERE org_id=$1
        AND conversation_id IN (SELECT id FROM conversations WHERE org_id=$1 AND candidate_id=$2) AND status IN ('PENDING','DRAFT')`, [org, target.id]);
      if (source.opted_out_at || target.opted_out_at) await stopContact(q, org, target.id, user.id);
      await q.rows(`UPDATE candidates SET name='Hồ sơ đã hợp nhất',phone=NULL,phone_original=NULL,area=NULL,start_day=NULL,
        desired_shift=NULL,housing=NULL,redacted_at=now() WHERE org_id=$1 AND id=$2`, [org, source.id]);
      await q.rows('INSERT INTO candidate_merges(org_id,source_id,target_id,actor_id) VALUES($1,$2,$3,$4)', [org, source.id, target.id, user.id]);
      await audit(q, org, user.id, 'CANDIDATE_MERGED', target.id, { source_id: source.id });
      return { id: target.id };
    });
  });
  app.get('/api/export/applications', async (request, reply) => {
    const user = await auth(request);
    managers(user);
    const rows = await db.rows(`SELECT a.id,c.name,c.phone,c.area,a.status,a.source,a.created_at FROM applications a
      JOIN candidates c ON c.org_id=a.org_id AND c.id=a.candidate_id WHERE a.org_id=$1 AND c.redacted_at IS NULL ORDER BY a.created_at`, [user.org_id]);
    await audit(db, user.org_id, user.id, 'APPLICATIONS_EXPORTED', undefined, { count: rows.length });
    reply.header('Content-Disposition', 'attachment; filename="ung-vien.csv"').type('text/csv; charset=utf-8');
    return '\uFEFF' + ['ID,Tên,Số điện thoại,Khu vực,Trạng thái,Nguồn,Ngày tạo',
      ...rows.map((row) => [row.id,row.name,row.phone,row.area,row.status,row.source,new Date(row.created_at).toISOString()].map(csvCell).join(','))].join('\r\n');
  });
  app.get('/api/calendar', async (request) => {
    const user = await auth(request);
    operators(user);
    const scope = [user.org_id, user.role, user.id];
    return {
      slots: await db.rows(`SELECT s.*, (SELECT count(*)::int FROM appointments a WHERE a.org_id=s.org_id AND a.slot_id=s.id AND a.status='CONFIRMED') AS booked
        FROM slots s WHERE s.org_id=$1 AND ends_at>now() ORDER BY starts_at LIMIT 100`, [user.org_id]),
      appointments: await db.rows(`SELECT t.*,c.name,s.location FROM appointments t JOIN applications a ON a.org_id=t.org_id AND a.id=t.application_id
        JOIN candidates c ON c.org_id=a.org_id AND c.id=a.candidate_id LEFT JOIN slots s ON s.org_id=t.org_id AND s.id=t.slot_id
        WHERE t.org_id=$1 AND ($2<>'RECRUITER' OR a.assignee_id=$3) ORDER BY t.starts_at NULLS FIRST LIMIT 200`, scope),
      tasks: await db.rows(`SELECT t.*,c.name,m.name AS assignee_name FROM tasks t JOIN applications a ON a.org_id=t.org_id AND a.id=t.application_id
        JOIN candidates c ON c.org_id=a.org_id AND c.id=a.candidate_id LEFT JOIN members m ON m.org_id=t.org_id AND m.id=t.assignee_id
        WHERE t.org_id=$1 AND t.status='OPEN' AND ($2<>'RECRUITER' OR a.assignee_id=$3) ORDER BY t.priority DESC,t.due_at LIMIT 200`, scope),
    };
  });
  app.post('/api/slots', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ starts_at: instant, ends_at: instant, capacity: z.number().int().min(1).max(100), location: text() })
      .refine((item) => item.ends_at > item.starts_at && Date.parse(item.starts_at) > Date.now(), { message: 'Khung giờ cần hợp lệ và ở tương lai.' }).parse(request.body);
    const key = id();
    await db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      await q.rows('INSERT INTO slots(org_id,id,starts_at,ends_at,capacity,location) VALUES($1,$2,$3,$4,$5,$6)', [user.org_id, key, data.starts_at, data.ends_at, data.capacity, data.location]);
      await audit(q, user.org_id, user.id, 'SLOT_CREATED', key);
    });
    return { id: key };
  });
  app.post('/api/appointments', async (request) => {
    const user = await auth(request);
    const data = z.object({ application_id: ref, slot_id: ref.nullish(), note: z.string().trim().max(500).optional() }).parse(request.body);
    return changeAppointment(db, user, { app: data.application_id, slot: data.slot_id, note: data.note });
  });
  app.patch('/api/appointments/:id', async (request) => {
    const user = await auth(request);
    const data = z.object({ slot_id: ref.nullable().optional(), status: z.enum(['PROPOSED','CONFIRMED','CANCELLED','COMPLETED','NO_SHOW']).optional(), note: z.string().trim().max(500).optional() }).parse(request.body);
    return changeAppointment(db, user, { target: params(request), slot: data.slot_id, status: data.status, note: data.note });
  });
  app.post('/api/tasks/:id/complete', async (request) => {
    const user = await auth(request);
    operators(user);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      const task = required(await q.one('SELECT * FROM tasks WHERE org_id=$1 AND id=$2', [user.org_id, params(request)]));
      await application(q, user, task.application_id);
      await q.rows("UPDATE tasks SET status='COMPLETED' WHERE org_id=$1 AND id=$2 AND status='OPEN'", [user.org_id, task.id]);
      await audit(q, user.org_id, user.id, 'TASK_COMPLETED', task.id);
      return { ok: true };
    });
  });
  app.post('/api/conversations/:id/followup', async (request) => {
    const user = await auth(request);
    managers(user);
    const input = z.object({ appointment_id: ref, due_at: instant }).parse(request.body);
    const org = user.org_id;
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const thread = await conversation(q, user, params(request));
      const appointment = required(await q.one("SELECT * FROM appointments WHERE org_id=$1 AND id=$2 AND application_id=$3 AND status='CONFIRMED'", [org, input.appointment_id, thread.application_id]));
      if (Date.parse(input.due_at) >= new Date(appointment.starts_at).getTime() || Date.parse(input.due_at) < Date.now() - 5_000) throw new ApiError(409, 'Nhắc lịch phải diễn ra trước giờ hẹn.');
      const job = await activeJob(q, org, thread.job_id);
      if (!job) throw new ApiError(409, 'Đơn tuyển hiện chưa có phiên bản hợp lệ.');
      if (await q.one(`SELECT 1 FROM outbox WHERE org_id=$1 AND conversation_id=$2 AND actor='FOLLOWUP'
        AND payload->>'appointment_id'=$3 AND status IN ('PENDING','SENDING','SENT','DELIVERY_UNKNOWN')`, [org, thread.id, appointment.id])) {
        throw new ApiError(409, 'Lịch hẹn này đã có lời nhắc.');
      }
      const key = await enqueue(q, org, { type: 'SEND', actor: 'FOLLOWUP', connection: thread.connection_id, conversation: thread.id, revision: thread.revision,
        job: job.id, version: job.version, due: new Date(input.due_at), payload: { appointment_id: appointment.id, original_due_at: input.due_at,
          reply_text: 'Bạn có lịch hẹn tuyển dụng lúc ' + new Date(appointment.starts_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) + ' (giờ Việt Nam). Bạn có thể nhắn để đổi lịch.' } });
      await audit(q, org, user.id, 'FOLLOWUP_QUEUED', thread.id, { action_id: key });
      return { id: key };
    });
  });
  app.get('/api/followup-notice', async (request) => { operators(await auth(request)); return { text: FOLLOWUP_NOTICE }; });

  app.get('/api/posts', async (request) => {
    const user = await auth(request);
    return db.rows(`SELECT p.*,v.facts->>'title' AS job_title,c.name AS page_name,c.provider,
      (SELECT o.id FROM outbox o WHERE o.org_id=p.org_id AND o.post_id=p.id AND o.status='DELIVERY_UNKNOWN' ORDER BY o.created_at DESC LIMIT 1) AS review_action,
      (SELECT r.reviewed_at FROM outbox o JOIN outbox_reviews r ON r.org_id=o.org_id AND r.outbox_id=o.id
        WHERE o.org_id=p.org_id AND o.post_id=p.id ORDER BY r.reviewed_at DESC LIMIT 1) AS reviewed_at FROM posts p
      JOIN job_versions v ON v.org_id=p.org_id AND v.job_id=p.job_id AND v.version=p.job_version
      JOIN connections c ON c.org_id=p.org_id AND c.id=p.connection_id WHERE p.org_id=$1 ORDER BY p.created_at DESC LIMIT 200`, [user.org_id]);
  });
  app.post('/api/posts/variants', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ job_id: ref, style: z.enum(['formal','friendly']), cta: z.enum(['message','comment']) }).parse(request.body);
    const job = required(await activeJob(db, user.org_id, data.job_id), 'Đơn tuyển chưa có phiên bản đang hiệu lực.');
    return { variants: copyVariants(job.facts, data.style, data.cta), version: job.version };
  });
  app.post('/api/posts', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ job_id: ref, connection_id: ref, content: text(3500), asset_id: ref.nullable().optional(),
      job_version: z.number().int().min(1).optional() }).parse(request.body);
    const org = user.org_id;
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const job = required(await activeJob(q, org, data.job_id), 'Đơn tuyển chưa có phiên bản đang hiệu lực.');
      if (data.job_version && data.job_version !== job.version) throw new ApiError(409, 'Phiên bản đơn tuyển đã thay đổi.');
      required(await q.one('SELECT id FROM connections WHERE org_id=$1 AND id=$2', [org, data.connection_id]));
      if (data.asset_id) required(await q.one('SELECT id FROM assets WHERE org_id=$1 AND id=$2', [org, data.asset_id]));
      const key = id();
      await q.rows(`INSERT INTO posts(org_id,id,job_id,job_version,connection_id,content,asset_id)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [org, key, job.id, job.version, data.connection_id, data.content, data.asset_id ?? null]);
      await audit(q, org, user.id, 'POST_DRAFT_CREATED', key, { job_version: job.version });
      return { id: key };
    });
  });
  app.patch('/api/posts/:id', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ action: z.enum(['edit','submit','approve','schedule','cancel']), content: text(3500).optional(),
      scheduled_at: instant.optional(), fault: z.enum(['SEND_TIMEOUT','TOKEN_EXPIRED','RATE_LIMIT']).optional() }).parse(request.body);
    const org = user.org_id;
    return db.transaction(async (q) => {
      await lockOrg(q, org);
      const post = required(await q.one('SELECT * FROM posts WHERE org_id=$1 AND id=$2', [org, params(request)]));
      const job = await activeJob(q, org, post.job_id);
      const action = data.action;
      let status: string;
      if (action === 'cancel' && ['SCHEDULED','DRAFT','PENDING_APPROVAL','APPROVED','FAILED'].includes(post.status)) {
        status = 'CANCELLED';
        await q.rows("UPDATE outbox SET status='BLOCKED',reason='POST_CANCELLED',finished_at=now() WHERE org_id=$1 AND post_id=$2 AND status='PENDING'", [org, post.id]);
      } else if (action === 'edit' && data.content && job && ['DRAFT','PENDING_APPROVAL','APPROVED','FAILED'].includes(post.status)) {
        status = 'DRAFT';
        await q.rows('UPDATE posts SET content=$3,job_version=$4,approved_by=NULL,approved_at=NULL WHERE org_id=$1 AND id=$2', [org, post.id, data.content, job.version]);
      } else if (action === 'submit' && post.status === 'DRAFT' && job && job.version === post.job_version) status = 'PENDING_APPROVAL';
      else if (action === 'approve' && post.status === 'PENDING_APPROVAL' && job && job.version === post.job_version) {
        status = 'APPROVED';
        await q.rows('UPDATE posts SET approved_by=$3,approved_at=now() WHERE org_id=$1 AND id=$2', [org, post.id, user.id]);
      } else if (action === 'schedule' && post.status === 'APPROVED' && data.scheduled_at && job && job.version === post.job_version) {
        if (Date.parse(data.scheduled_at) < Date.now() - 60_000 || Date.parse(data.scheduled_at) >= new Date(job.valid_until).getTime()) throw new ApiError(409, 'Chọn giờ đăng trước khi đơn hết hạn.');
        status = 'SCHEDULED';
        const connector = required(await q.one('SELECT provider FROM connections WHERE org_id=$1 AND id=$2', [org, post.connection_id]));
        await q.rows('UPDATE posts SET scheduled_at=$3 WHERE org_id=$1 AND id=$2', [org, post.id, data.scheduled_at]);
        await enqueue(q, org, { type: 'PUBLISH', actor: 'PUBLISH', connection: post.connection_id, post: post.id, job: job.id,
          version: job.version, due: new Date(data.scheduled_at), payload: { fault: connector.provider === 'DEMO' ? data.fault : undefined } });
      } else throw new ApiError(409, 'Thao tác không hợp lệ. Kiểm tra trạng thái và phiên bản đơn tuyển.');
      await q.rows('UPDATE posts SET status=$3,reason=NULL WHERE org_id=$1 AND id=$2', [org, post.id, status]);
      await audit(q, org, user.id, 'POST_' + status, post.id);
      return { id: post.id, status };
    });
  });

  app.post('/api/deliveries/:id/review', async (request) => {
    const user = await auth(request);
    managers(user);
    const input = z.object({ outcome: z.enum(['CHECKED_WITH_PROVIDER','NO_PROVIDER_EVIDENCE']) }).parse(request.body);
    return db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      const action = required(await q.one("SELECT id,status FROM outbox WHERE org_id=$1 AND id=$2 AND status IN ('DELIVERY_UNKNOWN','FAILED','BLOCKED')", [user.org_id, params(request)]));
      await q.rows(`INSERT INTO outbox_reviews(org_id,outbox_id,actor_id,outcome) VALUES($1,$2,$3,$4)
        ON CONFLICT(org_id,outbox_id) DO UPDATE SET actor_id=EXCLUDED.actor_id,outcome=EXCLUDED.outcome,reviewed_at=now()`,
        [user.org_id, action.id, user.id, input.outcome]);
      await audit(q, user.org_id, user.id, 'DELIVERY_REVIEW_RECORDED', action.id, { outcome: input.outcome });
      return { ok: true };
    });
  });
  app.post('/api/assets', async (request) => {
    const user = await auth(request);
    managers(user);
    const data = z.object({ mime: z.enum(['image/png','image/jpeg','image/webp']), data: z.string().max(2_800_000).regex(/^[A-Za-z0-9+/]*={0,2}$/) }).parse(request.body);
    const buffer = Buffer.from(data.data, 'base64');
    const valid = data.mime === 'image/png' ? buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : data.mime === 'image/jpeg' ? buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
        : buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if (!valid || buffer.length < 20 || buffer.length > 2_000_000) throw new ApiError(400, 'Chọn ảnh PNG, JPEG hoặc WebP hợp lệ dưới 2 MB.');
    const key = id();
    await db.rows('INSERT INTO assets(org_id,id,mime,content,creator) VALUES($1,$2,$3,$4,$5)', [user.org_id, key, data.mime, buffer, user.id]);
    await audit(db, user.org_id, user.id, 'PRIVATE_ASSET_CREATED', key);
    return { id: key };
  });
  app.get('/api/assets/:id', async (request, reply) => {
    const user = await auth(request);
    managers(user);
    const row = required(await db.one('SELECT mime,content FROM assets WHERE org_id=$1 AND id=$2', [user.org_id, params(request)]));
    reply.type(row.mime).header('Content-Disposition', 'inline').header('X-Content-Type-Options', 'nosniff');
    return Buffer.from(row.content);
  });
}
