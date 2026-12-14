import type { Database, Query, Row } from './db';
import { activeJob, audit, decipher, fold, id, lockOrg, redact, required } from './core';
import { addTask, enqueue, handoff, invalidateJob, stage } from './domain';
import { eligibility } from './policy';
import { DeliveryError, demoConnector, facebookConnector, mockAi, openAi, proposal, topicText, type AiProvider, type SocialConnector } from './providers';

export type WorkerOptions = {
  encryptionKey?: string; openAiKey?: string; demo?: SocialConnector; facebook?: SocialConnector; aiEnabled?: boolean; facebookEnabled?: boolean; localAi?: AiProvider;
};
const STALE = "claimed_at < now() - interval '45 seconds'";
export function makeWorker(db: Database, options: WorkerOptions = {}) {
  const externalAi = options.aiEnabled && options.openAiKey ? openAi(options.openAiKey) : undefined;
  const facebook = options.facebook ?? facebookConnector();
  const mock = options.demo ?? demoConnector;
  const rules = options.localAi ?? mockAi;

  async function finish(q: Query, work: Row, status: string, reason?: string, providerId?: string, policy?: string) {
    await q.rows(`UPDATE outbox SET status=$3,reason=$4,provider_id=$5,policy_version=COALESCE($6,policy_version),
      finished_at=now() WHERE org_id=$1 AND id=$2`,
      [work.org_id, work.id, status, reason ?? null, providerId ?? null, policy ?? null]);
    if (work.type !== 'AI') await audit(q, work.org_id, 'WORKER', work.type + '_' + status, work.post_id ?? work.conversation_id,
      { reason: reason ?? null, action_id: work.id, policy_version: policy ?? work.policy_version ?? null });
  }
  async function block(q: Query, work: Row, reason: string, thread?: Row, policy?: string) {
    await finish(q, work, 'BLOCKED', reason, undefined, policy);
    if (work.post_id) {
      const review = reason.startsWith('JOB_');
      await q.rows('UPDATE posts SET status=$3,reason=$4 WHERE org_id=$1 AND id=$2 AND status IN (\'PUBLISHING\',\'SCHEDULED\')',
        [work.org_id, work.post_id, review ? 'PENDING_APPROVAL' : 'FAILED', reason]);
    } else if (thread && work.type === 'SEND' && !['OPTED_OUT','CONVERSATION_CHANGED'].includes(reason)) {
      await addTask(q, work.org_id, thread.application_id, 'Kiểm tra tin bị chặn gửi · ' + reason, 'BLOCKED_SEND');
    }
  }
  async function recover() {
    const stale = await db.rows(`SELECT * FROM outbox WHERE status='SENDING' AND ${STALE} ORDER BY claimed_at LIMIT 25`);
    for (const work of stale) {
      await db.transaction(async (q) => {
        await lockOrg(q, work.org_id);
        const current = await q.one(`SELECT * FROM outbox WHERE org_id=$1 AND id=$2 AND status='SENDING' AND ${STALE}`, [work.org_id, work.id]);
        if (!current) return;
        if (current.type === 'AI') {
          if (current.attempts >= 3) {
            await finish(q, current, 'FAILED', 'AI_RESTART_LIMIT');
            const thread = await q.one('SELECT * FROM conversations WHERE org_id=$1 AND id=$2', [work.org_id, work.conversation_id]);
            if (thread && thread.revision === work.revision) await handoff(q, work.org_id, thread, 'AI_RESTART_LIMIT');
          } else await q.rows("UPDATE outbox SET status='PENDING',claimed_at=NULL,due_at=now() WHERE org_id=$1 AND id=$2", [work.org_id, work.id]);
        } else {
          await finish(q, current, 'DELIVERY_UNKNOWN', 'WORKER_INTERRUPTED');
          if (work.post_id) await q.rows("UPDATE posts SET status='DELIVERY_UNKNOWN',reason='WORKER_INTERRUPTED' WHERE org_id=$1 AND id=$2", [work.org_id, work.post_id]);
        }
      });
    }
  }
  async function processAi(work: Row, thread: Row, connection: Row, context: string, reservation: string | null) {
    const org = work.org_id;
    const start = performance.now();
    let classification;
    let error = false;
    const provider = reservation ? externalAi : rules;
    try {
      if (connection.provider === 'FACEBOOK' && !reservation) {
        // With no remote budget, the bounded rules provider stays local.
        classification = await rules.classify(context);
      } else {
        classification = await provider!.classify(context, work.payload.fault);
      }
    } catch {
      error = true;
      classification = { intent: 'HUMAN' as const, needs_human: true, tokens: 0 };
    }
    await db.transaction(async (q) => {
      const liveOrg = await lockOrg(q, org);
      const row = await q.one("SELECT * FROM outbox WHERE org_id=$1 AND id=$2 AND status='SENDING' AND attempts=$3", [org, work.id, work.attempts]);
      if (reservation) {
        await q.rows('UPDATE ai_usage SET tokens=$3,latency_ms=$4,outcome=$5,input_tokens=$6,cached_tokens=$7,output_tokens=$8 WHERE org_id=$1 AND id=$2',
          [org, reservation, classification!.tokens, Math.round(performance.now() - start), error ? 'ERROR' : 'OK',
            ('input' in classification! ? classification.input : 0) ?? 0,
            ('cached' in classification! ? classification.cached : 0) ?? 0,
            ('output' in classification! ? classification.output : 0) ?? 0]);
      } else {
        await q.rows('INSERT INTO ai_usage(org_id,id,provider,tokens,latency_ms,outcome) VALUES($1,$2,$3,$4,$5,$6)',
          [org, id(), 'MOCK', 0, Math.round(performance.now() - start), error ? 'ERROR' : 'OK']);
      }
      if (!row) return;
      let current = required(await q.one('SELECT * FROM conversations WHERE org_id=$1 AND id=$2', [org, thread.id]));
      if (current.revision !== work.revision || current.status !== 'BOT_ACTIVE') {
        await block(q, work, 'STALE_AI');
        return;
      }
      const liveConnection = required(await q.one('SELECT * FROM connections WHERE org_id=$1 AND id=$2', [org, connection.id]));
      if (liveConnection.stopped || liveConnection.mode === 'MANUAL' || (liveConnection.mode === 'AUTO' && !liveOrg.automation)) {
        await block(q, work, 'AUTOMATION_DISABLED');
        return;
      }
      let job = await activeJob(q, org, current.job_id);
      const profile = required(await q.one('SELECT area,desired_shift,housing,start_day FROM candidates WHERE org_id=$1 AND id=$2', [org, current.candidate_id]));
      let available: Row[] = [];
      if (!job || current.kind === 'MESSAGE') {
        available = await q.rows(`SELECT j.id,j.code,v.version,v.facts FROM jobs j JOIN job_versions v
          ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.active_version
          WHERE j.org_id=$1 AND j.status='ACTIVE' AND v.state='APPROVED' AND v.valid_from<=now() AND v.valid_until>now()
          ORDER BY j.code`, [org]);
      }
      const normalized = fold(context);
      const preferences: { area?: string; desired_shift?: string; start_day?: string; housing?: boolean } = {};
      if (current.kind === 'MESSAGE' && !error) {
        if (/(muon|uu tien|tim|can) (lam|viec|khu vuc)/.test(normalized)) {
          const areas = [...new Set(available.map((entry) => entry.facts.area as string | null).filter((value): value is string => !!value))];
          const matches = areas.filter((area) => normalized.includes(fold(area)));
          if (matches.length === 1) preferences.area = matches[0];
        }
        if (/muon .*ca (ngay|sang|chieu|dem)|chi lam ca (ngay|sang|chieu|dem)/.test(normalized)) {
          const shift = normalized.match(/ca (ngay|sang|chieu|dem)/)?.[1];
          preferences.desired_shift = shift ? { ngay: 'Ca ngày', sang: 'Ca sáng', chieu: 'Ca chiều', dem: 'Ca đêm' }[shift] : undefined;
        }
        if (/khong can (cho o|ky tuc xa)/.test(normalized)) preferences.housing = false;
        else if (/can (cho o|ky tuc xa)/.test(normalized)) preferences.housing = true;
        const date = normalized.match(/(?:co the bat dau|bat dau lam)(?: tu| ngay)* (\d{4}-\d{2}-\d{2})/)?.[1];
        if (date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date) preferences.start_day = date;
        if (Object.values(preferences).some((value) => value !== undefined)) {
          await q.rows(`UPDATE candidates SET area=COALESCE($3,area),desired_shift=COALESCE($4,desired_shift),
            housing=COALESCE($5,housing),start_day=COALESCE($6,start_day) WHERE org_id=$1 AND id=$2 AND opted_out_at IS NULL`,
            [org, current.candidate_id, preferences.area ?? null, preferences.desired_shift ?? null, preferences.housing ?? null, preferences.start_day ?? null]);
          await audit(q, org, 'SYSTEM', 'CANDIDATE_PREFERENCES_RECORDED', current.candidate_id,
            { fields: Object.keys(preferences).filter((key) => preferences[key as keyof typeof preferences] !== undefined) });
        }
      }
      if (!job) {
        const matching = available.filter((entry) => normalized.includes(fold(entry.code)) || normalized.includes(fold(entry.facts.title)));
        if (matching.length === 1) {
          const selected = matching[0];
          // A new choice from an existing interest creates a separate application.
          if (current.job_id && current.job_id !== selected.id) {
            const existing = await q.one(`SELECT id,assignee_id FROM applications WHERE org_id=$1 AND candidate_id=$2 AND job_id=$3
              AND status NOT IN ('CLOSED','WITHDRAWN','STARTED') ORDER BY created_at DESC LIMIT 1`, [org, current.candidate_id, selected.id]);
            const application = existing?.id ?? id();
            if (!existing) {
              await q.rows(`INSERT INTO applications(org_id,id,candidate_id,job_id,source,status)
                SELECT org_id,$3,candidate_id,$4,source,'NEW' FROM applications WHERE org_id=$1 AND id=$2`,
                [org, current.application_id, application, selected.id]);
              await q.rows("INSERT INTO application_history(org_id,application_id,status) VALUES($1,$2,'NEW')", [org, application]);
            }
            current = required(await q.one(`UPDATE conversations SET job_id=$3,application_id=$4,assignee_id=$5
              WHERE org_id=$1 AND id=$2 RETURNING *`, [org, current.id, selected.id, application, existing?.assignee_id ?? null]));
          } else {
            await q.rows('UPDATE applications SET job_id=$3 WHERE org_id=$1 AND id=$2', [org, current.application_id, selected.id]);
            current = required(await q.one('UPDATE conversations SET job_id=$3 WHERE org_id=$1 AND id=$2 RETURNING *', [org, current.id, selected.id]));
          }
          job = await activeJob(q, org, selected.id);
        }
      }
      const desiredArea = preferences.area ?? profile.area;
      const desiredShift = preferences.desired_shift ?? profile.desired_shift;
      const desiredHousing = preferences.housing ?? profile.housing;
      const recommended = !job && desiredArea ? available.find((entry) => entry.id !== current.job_id
        && entry.facts.area && fold(entry.facts.area) === fold(desiredArea)
        && (!desiredShift || (entry.facts.shift && fold(entry.facts.shift).includes(fold(desiredShift))))
        && (!desiredHousing || (entry.facts.housing && /^co |^ho tro /.test(fold(entry.facts.housing))))) : undefined;
      const suggestion = recommended ? await activeJob(q, org, recommended.id) : undefined;
      const introduced = !!await q.one("SELECT 1 FROM messages WHERE org_id=$1 AND conversation_id=$2 AND actor IN ('BOT','HANDOFF','REVIEWED') LIMIT 1", [org, current.id]);
      const draft = proposal({ intent: classification!.intent, job, linked: !!current.job_id, public: current.kind === 'COMMENT',
        attachment: Boolean(work.payload.attachment), introduced, askedConsent: !!current.consent_prompt_at, needsHuman: classification!.needs_human, preferences, suggestion });
      let actor = 'BOT';
      if (draft.needs_human) {
        current = await handoff(q, org, current, error ? 'AI_TIMEOUT_OR_ERROR' : draft.handoff_reason!);
        actor = 'HANDOFF';
      }
      if (!(draft.needs_human && liveConnection.mode === 'ASSISTED')) {
        await enqueue(q, org, { type: 'SEND', connection: liveConnection.id, actor, conversation: current.id, revision: current.revision,
          job: job?.id ?? suggestion?.id ?? current.job_id, version: job?.version ?? suggestion?.version, status: liveConnection.mode === 'ASSISTED' ? 'DRAFT' : 'PENDING',
          payload: { ...draft, related_status: current.job_id && !job && !suggestion ? 'INACTIVE' : undefined, related_inactive_job: suggestion && current.job_id && !job ? current.job_id : undefined, fault: connection.provider === 'DEMO' ? work.payload.fault : undefined } });
      }
      await finish(q, work, error ? 'FAILED' : 'COMPLETED', error ? 'AI_TIMEOUT_OR_ERROR' : undefined);
      await audit(q, org, 'AI', error ? 'AI_FALLBACK' : 'AI_PROPOSAL_VALIDATED', current.id, { intent: draft.intent, fact_count: draft.referenced_fact_ids.length });
    });
  }
  let lastExpiryCheck = 0;
  async function expireJobs() {
    if (Date.now() - lastExpiryCheck < 12_000) return;
    lastExpiryCheck = Date.now();
    const due = await db.rows(`SELECT j.org_id,j.id FROM jobs j JOIN job_versions v
      ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.active_version
      WHERE j.status IN ('ACTIVE','PAUSED') AND v.valid_until<=now() ORDER BY v.valid_until LIMIT 30`);
    for (const job of due) {
      await db.transaction(async (q) => {
        await lockOrg(q, job.org_id);
        const expired = await q.one(`UPDATE jobs j SET status='EXPIRED' FROM job_versions v
          WHERE j.org_id=$1 AND j.id=$2 AND j.status IN ('ACTIVE','PAUSED')
          AND v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.active_version AND v.valid_until<=now() RETURNING j.id`,
          [job.org_id, job.id]);
        if (expired) {
          await invalidateJob(q, job.org_id, expired.id);
          await audit(q, job.org_id, 'WORKER', 'JOB_EXPIRED', expired.id);
        }
      });
    }
  }
  async function tick() {
    await expireJobs();
    await recover();
    const next = await db.one(`SELECT org_id,id FROM outbox WHERE status='PENDING' AND due_at<=now() ORDER BY due_at,created_at LIMIT 1`);
    if (!next) return false;
    const prepared = await db.transaction(async (q) => {
      const org = await lockOrg(q, next.org_id);
      const work = await q.one("SELECT * FROM outbox WHERE org_id=$1 AND id=$2 AND status='PENDING' AND due_at<=now()", [org.id, next.id]);
      if (!work) return undefined;
      const connection = required(await q.one('SELECT * FROM connections WHERE org_id=$1 AND id=$2', [org.id, work.connection_id]));
      const thread = work.conversation_id ? await q.one('SELECT * FROM conversations WHERE org_id=$1 AND id=$2', [org.id, work.conversation_id]) : undefined;
      const claim = async (policy?: string) => {
        await q.rows("UPDATE outbox SET status='SENDING',claimed_at=now(),attempts=attempts+1,policy_version=$3 WHERE org_id=$1 AND id=$2", [org.id, work.id, policy ?? null]);
        work.attempts += 1;
        work.policy_version = policy;
      };
      if (work.type === 'AI') {
        if (!thread || thread.revision !== work.revision || thread.status !== 'BOT_ACTIVE' || connection.stopped ||
          connection.mode === 'MANUAL' || (connection.mode === 'AUTO' && !org.automation)) {
          await block(q, work, 'AI_INACTIVE');
          return undefined;
        }
        const inbound = await q.rows(`SELECT body FROM messages WHERE org_id=$1 AND conversation_id=$2 AND direction='INBOUND'
          AND event_at >= $3::timestamptz - interval '8 seconds' AND event_at <= $3 ORDER BY event_at DESC LIMIT 4`,
          [org.id, thread.id, thread.last_interaction_at]);
        const context = inbound.reverse().map((message) => message.body).join(' ');
        let reservation: string | null = null;
        const topicOnly = await mockAi.classify(context);
        if (externalAi && connection.provider !== 'DEMO' && topicOnly.intent === 'UNKNOWN' && topicText(context).length > 5 && org.ai_daily_budget > 0) {
          const used = await q.one(`SELECT count(*)::int AS count FROM ai_usage WHERE org_id=$1 AND provider='OPENAI'
            AND created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`, [org.id]);
          if (used!.count < org.ai_daily_budget) {
            reservation = id();
            await q.rows("INSERT INTO ai_usage(org_id,id,provider,tokens,latency_ms,outcome) VALUES($1,$2,'OPENAI',0,0,'RESERVED')", [org.id, reservation]);
          }
        }
        await claim();
        return { work, thread, connection, org, context, reservation, ai: true as const };
      }
      const job = await activeJob(q, org.id, work.job_id);
      const post = work.post_id ? await q.one('SELECT * FROM posts WHERE org_id=$1 AND id=$2', [org.id, work.post_id]) : undefined;
      if (work.type === 'PUBLISH' && (!post || post.status !== 'SCHEDULED' || !post.approved_by || post.job_version !== work.job_version)) {
        await block(q, work, 'POST_APPROVAL_CHANGED');
        return undefined;
      }
      if ((work.payload.related_status === 'INACTIVE' && job) || (work.payload.related_inactive_job && await activeJob(q, org.id, work.payload.related_inactive_job))) {
        await block(q, work, 'JOB_CHANGED', thread);
        return undefined;
      }
      const now = new Date();
      const candidate = thread && await q.one('SELECT opted_out_at,redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [org.id, thread.candidate_id]);
      const consent = work.actor === 'FOLLOWUP' && thread && await q.one(`SELECT 1 FROM consents WHERE org_id=$1 AND candidate_id=$2
        AND purpose='APPOINTMENT_REMINDER' AND revoked_at IS NULL LIMIT 1`, [org.id, thread.candidate_id]);
      const appointment = work.actor === 'FOLLOWUP' && thread && await q.one(`SELECT 1 FROM appointments t JOIN applications a
        ON a.org_id=t.org_id AND a.id=t.application_id WHERE t.org_id=$1 AND t.id=$2 AND t.application_id=$3
        AND t.status='CONFIRMED' AND t.starts_at>now() AND a.status NOT IN ('WITHDRAWN','CLOSED','STARTED')`, [org.id, work.payload.appointment_id, thread.application_id]);
      const followups = work.actor === 'FOLLOWUP' && thread ? await q.one(`SELECT max(finished_at) AS last,
        count(*) FILTER (WHERE payload->>'appointment_id'=$3)::int AS count FROM outbox
        WHERE org_id=$1 AND conversation_id=$2 AND actor='FOLLOWUP' AND status='SENT'`, [org.id, thread.id, work.payload.appointment_id]) : undefined;
      const member = work.payload.user_id && await q.one("SELECT id,role FROM members WHERE org_id=$1 AND id=$2 AND role<>'VIEWER'", [org.id, work.payload.user_id]);
      const authorizedHuman = !!member && !!thread && (member.role !== 'RECRUITER' || thread.assignee_id === member.id)
        && (work.actor === 'REVIEWED' || thread.owner_id === member.id);
      await q.rows('SELECT pg_advisory_xact_lock(hashtext($1))', ['outbound-rate:' + connection.provider]);
      const counts = await q.one(`SELECT count(*) FILTER (WHERE o.org_id=$1)::int AS tenant,
        count(*) FILTER (WHERE o.org_id=$1 AND o.connection_id=$2)::int AS connection,
        count(*) FILTER (WHERE o.org_id=$1 AND o.conversation_id=$3)::int AS conversation,count(*)::int AS provider
        FROM outbox o JOIN connections c ON c.org_id=o.org_id AND c.id=o.connection_id
        WHERE c.provider=$4 AND o.claimed_at>now()-interval '1 minute' AND o.type IN ('SEND','PUBLISH')`,
        [org.id, connection.id, thread?.id ?? null, connection.provider]);
      const evaluationWork = { ...work, due_at: post?.scheduled_at ?? work.payload.original_due_at ?? work.due_at };
      const decision = eligibility({ org, connection, work: evaluationWork, thread, now, currentVersion: job?.version, optedOut: !!(candidate?.opted_out_at || candidate?.redacted_at),
        consent: !!consent, appointmentValid: !!appointment, followupCount: followups?.count, previousFollowup: followups?.last,
        authorizedHuman, recentTenant: counts?.tenant, recentConnection: counts?.connection, recentConversation: counts?.conversation, recentProvider: counts?.provider });
      if (!decision.allowed) {
        if (decision.reason === 'TOKEN_EXPIRED') await q.rows("UPDATE connections SET status='TOKEN_EXPIRED',last_error='TOKEN_EXPIRED' WHERE org_id=$1 AND id=$2", [org.id, connection.id]);
        await block(q, work, decision.reason, thread, decision.policy_version);
        return undefined;
      }
      if (connection.provider === 'FACEBOOK' && !options.facebookEnabled && !options.facebook) {
        await block(q, work, 'FACEBOOK_LIVE_DISABLED', thread, decision.policy_version);
        return undefined;
      }
      if (connection.provider === 'FACEBOOK' && (!connection.token_cipher || !options.encryptionKey)) {
        await block(q, work, 'TOKEN_UNAVAILABLE', thread, decision.policy_version);
        return undefined;
      }
      let token: string | undefined;
      try {
        if (connection.provider === 'FACEBOOK') token = decipher(connection.token_cipher, options.encryptionKey!, org.id + ':' + connection.id);
      } catch {
        await q.rows("UPDATE connections SET status='ERROR',last_error='TOKEN_DECRYPT_FAILED' WHERE org_id=$1 AND id=$2", [org.id, connection.id]);
        await block(q, work, 'TOKEN_DECRYPT_FAILED', thread, decision.policy_version);
        return undefined;
      }
      const asset = post?.asset_id ? await q.one('SELECT content,mime FROM assets WHERE org_id=$1 AND id=$2', [org.id, post.asset_id]) : undefined;
      await claim(decision.policy_version);
      if (post) await q.rows("UPDATE posts SET status='PUBLISHING',reason=NULL WHERE org_id=$1 AND id=$2", [org.id, post.id]);
      return { work, thread, connection, post, asset, token, ai: false as const };
    });
    if (!prepared) return true;
    if (prepared.ai) {
      await processAi(prepared.work, prepared.thread, prepared.connection, prepared.context, prepared.reservation);
      return true;
    }
    const { work, thread, connection, post, asset, token } = prepared;
    const provider = connection.provider === 'DEMO' ? mock : facebook;
    let providerResult: { id: string; url?: string | null } | undefined;
    let error: DeliveryError | undefined;
    try {
      const data = { page: connection.page_id, key: work.id, token, fault: connection.provider === 'DEMO' ? work.payload.fault : undefined };
      if (post) providerResult = await provider.publish({ ...data, text: post.content, asset: asset as { content: Uint8Array; mime: string } | undefined });
      else providerResult = await provider.send({ ...data, target: thread!.recipient, kind: thread!.kind, text: work.payload.reply_text });
    } catch (exception) {
      error = exception instanceof DeliveryError ? exception : new DeliveryError('DELIVERY_UNKNOWN');
    }
    await db.transaction(async (q) => {
      await lockOrg(q, work.org_id);
      const stillClaimed = await q.one("SELECT 1 FROM outbox WHERE org_id=$1 AND id=$2 AND status='SENDING' AND attempts=$3", [work.org_id, work.id, work.attempts]);
      if (!stillClaimed) return;
      if (error) {
        const reason = error.code;
        if (reason === 'TOKEN_EXPIRED') await q.rows("UPDATE connections SET status='TOKEN_EXPIRED',last_error=$3 WHERE org_id=$1 AND id=$2 AND credential_revision=$4", [work.org_id, connection.id, reason, connection.credential_revision]);
        if (reason === 'PERMISSION_DENIED') {
          await q.rows("UPDATE connections SET status='LIMITED',last_error=$3 WHERE org_id=$1 AND id=$2 AND credential_revision=$4",
            [work.org_id, connection.id, reason, connection.credential_revision]);
        }
        if (reason === 'RATE_LIMIT') {
          const after = Math.max(error.retryAfter * 1000, 2000 * 2 ** work.attempts) + Math.floor(Math.random() * 250);
          const due = new Date(Date.now() + after);
          await q.rows('UPDATE connections SET blocked_until=$3,last_error=$4 WHERE org_id=$1 AND id=$2', [work.org_id, connection.id, due, reason]);
          if (work.attempts < 3) {
            await q.rows("UPDATE outbox SET status='PENDING',due_at=$3,reason=$4 WHERE org_id=$1 AND id=$2", [work.org_id, work.id, due, reason]);
            if (post) await q.rows("UPDATE posts SET status='SCHEDULED',reason=$3 WHERE org_id=$1 AND id=$2", [work.org_id, post.id, reason]);
            return;
          }
        }
        const status = reason === 'DELIVERY_UNKNOWN' ? reason : 'FAILED';
        await finish(q, work, status, reason);
        if (post) await q.rows('UPDATE posts SET status=$3,reason=$4 WHERE org_id=$1 AND id=$2', [work.org_id, post.id, status, reason]);
        else if (thread) await addTask(q, work.org_id, thread.application_id, 'Đối soát tin nhắn · ' + reason, 'DELIVERY_REVIEW', new Date(), 2);
        return;
      }
      if (post) {
        await q.rows("UPDATE posts SET status='PUBLISHED',external_post_id=$3,url=$4,reason=NULL WHERE org_id=$1 AND id=$2",
          [work.org_id, post.id, providerResult!.id, connection.provider === 'DEMO' ? '/content?post=' + post.id : providerResult!.url ?? null]);
      } else if (thread) {
        const profile = await q.one('SELECT redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [work.org_id, thread.candidate_id]);
        await q.rows(`INSERT INTO messages(org_id,id,conversation_id,direction,actor,body,external_id,demo,facts)
          VALUES($1,$2,$3,'OUTBOUND',$4,$5,$6,$7,$8)`, [work.org_id, id(), thread.id, work.actor,
          profile?.redacted_at ? '[đã xóa]' : redact(work.payload.reply_text), providerResult!.id, connection.provider === 'DEMO', JSON.stringify(work.payload.referenced_fact_ids ?? [])]);
        if (work.payload.consent_prompt && !profile?.redacted_at) {
          await q.rows('UPDATE conversations SET consent_prompt_at=now() WHERE org_id=$1 AND id=$2', [work.org_id, thread.id]);
        }
        await q.rows('UPDATE conversations SET unread=false,updated_at=now() WHERE org_id=$1 AND id=$2 AND revision=$3', [work.org_id, thread.id, work.revision]);
      }
      if (thread && work.actor === 'BOT') {
        const row = await q.one('SELECT status FROM applications WHERE org_id=$1 AND id=$2', [work.org_id, thread.application_id]);
        if (row?.status === 'NEW') await stage(q, work.org_id, thread.application_id, work.payload.consent_prompt ? 'CONTACT_REQUESTED' : 'CONSULTING');
      }
      await q.rows(`UPDATE connections SET blocked_until=NULL,last_error=NULL WHERE org_id=$1 AND id=$2
        AND last_error='RATE_LIMIT' AND blocked_until<=now()`, [work.org_id, connection.id]);
      await finish(q, work, 'SENT', undefined, providerResult!.id);
    });
    return true;
  }
  return { tick, recover };
}

export function runWorker(worker: ReturnType<typeof makeWorker>, interval = 320) {
  let stopping = false;
  let running = false;
  let timer: NodeJS.Timeout;
  let active: Promise<void> | undefined;
  let healthy = true;
  let lastTick = new Date();
  const loop = () => {
    if (stopping || running) return;
    running = true;
    active = (async () => {
      try {
        const worked = await worker.tick();
        healthy = true;
        lastTick = new Date();
        if (!stopping) timer = setTimeout(loop, worked ? 5 : interval);
      } catch (error) {
        if (healthy) console.error('worker_tick_failed', (error as Error).name);
        healthy = false;
        if (!stopping) timer = setTimeout(loop, 1500);
      } finally {
        running = false;
      }
    })();
  };
  loop();
  return {
    status: () => ({ healthy, last_tick: lastTick }),
    wake() { if (!running && !stopping) { clearTimeout(timer); loop(); } },
    async close() { stopping = true; clearTimeout(timer); await active; },
  };
}
