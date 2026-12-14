import { z } from 'zod';
import type { Database, Query, Row } from './db';
import { activeJob, ApiError, audit, CONSENT_NOTICE, FOLLOWUP_NOTICE, fold, id, jobInput, lockOrg, managers, normalizePhone, operators, phoneIn, redact, required, type User } from './core';

export async function conversation(q: Query, user: User, target: string) {
  return required(await q.one(`SELECT * FROM conversations WHERE org_id=$1 AND id=$2
    AND ($3 <> 'RECRUITER' OR assignee_id=$4)`, [user.org_id, target, user.role, user.id]));
}
export async function application(q: Query, user: User, target: string) {
  return required(await q.one(`SELECT * FROM applications WHERE org_id=$1 AND id=$2
    AND ($3 <> 'RECRUITER' OR assignee_id=$4)`, [user.org_id, target, user.role, user.id]));
}
export async function stage(q: Query, org: string, app: string, value: string) {
  await q.rows('UPDATE applications SET status=$3,updated_at=now() WHERE org_id=$1 AND id=$2', [org, app, value]);
  await q.rows('INSERT INTO application_history(org_id,application_id,status) VALUES($1,$2,$3)', [org, app, value]);
}
export async function assign(q: Query, org: string, app: string, assignee: string | null, actor: string) {
  if (assignee) required(await q.one(`SELECT id FROM members WHERE org_id=$1 AND id=$2 AND role<>'VIEWER'`, [org, assignee]));
  const record = required(await q.one('SELECT * FROM applications WHERE org_id=$1 AND id=$2', [org, app]));
  await q.rows('UPDATE applications SET assignee_id=$3,updated_at=now() WHERE org_id=$1 AND id=$2', [org, app, assignee]);
  await q.rows(`UPDATE conversations SET assignee_id=$3,owner_id=CASE WHEN owner_id=$3 THEN owner_id END,
    status=CASE WHEN status='HUMAN_ACTIVE' AND owner_id IS DISTINCT FROM $3 THEN 'HANDOFF_PENDING' ELSE status END,
    revision=revision+1,updated_at=now() WHERE org_id=$1 AND application_id=$2`, [org, app, assignee]);
  await q.rows("UPDATE tasks SET assignee_id=$3 WHERE org_id=$1 AND application_id=$2 AND status='OPEN'", [org, app, assignee]);
  if (assignee) {
    await q.rows('UPDATE members SET last_assigned=now() WHERE org_id=$1 AND id=$2', [org, assignee]);
    if (['NEW','CONSULTING','CONTACT_REQUESTED'].includes(record.status)) await stage(q, org, app, 'ASSIGNED');
  }
  await audit(q, org, actor, 'APPLICATION_ASSIGNED', app, { assignee });
}
export async function assignmentChoice(q: Query, org: string, area: string | null, job: string | null) {
  return (await q.one(`SELECT m.id FROM members m WHERE m.org_id=$1 AND m.role='RECRUITER' AND m.on_duty
    ORDER BY COALESCE(m.area=$2,false) DESC,
      (SELECT count(*) FROM applications a WHERE a.org_id=m.org_id AND a.assignee_id=m.id
        AND a.job_id=$3 AND a.status IN ('HIRED','STARTED')) DESC,
      (SELECT count(*) FROM applications a WHERE a.org_id=m.org_id AND a.assignee_id=m.id
        AND a.status NOT IN ('HIRED','STARTED','CLOSED','WITHDRAWN')),
      m.last_assigned NULLS FIRST,m.id LIMIT 1`, [org, area, job]))?.id ?? null;
}
export async function addTask(q: Query, org: string, app: string, title: string, kind = 'CONTACT', due = new Date(), priority = 0, appointment?: string) {
  const application = required(await q.one('SELECT assignee_id FROM applications WHERE org_id=$1 AND id=$2', [org, app]));
  const existing = await q.one(`SELECT id FROM tasks WHERE org_id=$1 AND application_id=$2 AND kind=$3 AND status='OPEN'
    AND appointment_id IS NOT DISTINCT FROM $4::text`, [org, app, kind, appointment ?? null]);
  if (existing) return existing.id as string;
  const task = id();
  await q.rows(`INSERT INTO tasks(org_id,id,application_id,assignee_id,title,kind,due_at,priority,appointment_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [org, task, app, application.assignee_id, title, kind, due, priority, appointment ?? null]);
  return task;
}
export async function invalidateConversation(q: Query, org: string, thread: string, reason: string) {
  await q.rows(`UPDATE outbox SET status='BLOCKED',reason=$3,finished_at=now() WHERE org_id=$1 AND conversation_id=$2
    AND status IN ('PENDING','DRAFT') AND actor IN ('BOT','FOLLOWUP','HANDOFF')`, [org, thread, reason]);
}
export async function invalidateJob(q: Query, org: string, job: string) {
  await q.rows(`UPDATE outbox SET status='BLOCKED',reason='JOB_CHANGED',finished_at=now()
    WHERE org_id=$1 AND job_id=$2 AND status IN ('PENDING','DRAFT')`, [org, job]);
  await q.rows(`UPDATE posts SET status='PENDING_APPROVAL',reason='JOB_CHANGED',approved_by=NULL,approved_at=NULL
    WHERE org_id=$1 AND job_id=$2 AND status IN ('APPROVED','SCHEDULED')`, [org, job]);
}
export async function saveJob(db: Database, user: User, input: z.input<typeof jobInput>, existing?: string) {
  managers(user);
  const parsed = jobInput.parse(input);
  const org = user.org_id;
  return db.transaction(async (q) => {
    await lockOrg(q, org);
    const job = existing ?? id();
    let version = 1;
    if (existing) {
      const current = required(await q.one('SELECT * FROM jobs WHERE org_id=$1 AND id=$2', [org, job]));
      if (parsed.expected_version !== undefined && parsed.expected_version !== current.latest_version) {
        throw new ApiError(409, 'Đơn đã có phiên bản mới. Tải lại trước khi chỉnh sửa.');
      }
      version = current.latest_version + 1;
      await q.rows("UPDATE jobs SET code=$3,latest_version=$4,status='DRAFT' WHERE org_id=$1 AND id=$2", [org, job, parsed.code, version]);
      await invalidateJob(q, org, job);
    } else {
      await q.rows('INSERT INTO jobs(org_id,id,code) VALUES($1,$2,$3)', [org, job, parsed.code]);
    }
    await q.rows(`INSERT INTO job_versions(org_id,job_id,version,facts,valid_from,valid_until,state)
      VALUES($1,$2,$3,$4,$5,$6,'DRAFT')`, [org, job, version, JSON.stringify(parsed.facts), parsed.valid_from, parsed.valid_until]);
    await audit(q, org, user.id, 'JOB_VERSION_SAVED', job, { version });
    return { id: job, version };
  });
}
export async function transitionJob(db: Database, user: User, target: string, action: string, expectedVersion: number | undefined) {
  managers(user);
  const org = user.org_id;
  return db.transaction(async (q) => {
    await lockOrg(q, org);
    const job = required(await q.one(`SELECT j.*,v.facts,v.valid_until FROM jobs j JOIN job_versions v
      ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.latest_version WHERE j.org_id=$1 AND j.id=$2`, [org, target]));
    if (expectedVersion !== undefined && expectedVersion !== job.latest_version) throw new ApiError(409, 'Phiên bản đã thay đổi. Tải lại để kiểm tra.');
    if (action === 'submit' && job.status === 'DRAFT') {
      await q.rows("UPDATE job_versions SET state='PENDING_REVIEW' WHERE org_id=$1 AND job_id=$2 AND version=$3", [org, target, job.latest_version]);
      await q.rows("UPDATE jobs SET status='PENDING_REVIEW' WHERE org_id=$1 AND id=$2", [org, target]);
    } else if (action === 'approve' && job.status === 'PENDING_REVIEW') {
      if (!job.facts.verified_on || new Date(job.valid_until) <= new Date()) throw new ApiError(409, 'Cần ngày xác minh và thời hạn hợp lệ.');
      await invalidateJob(q, org, target);
      await q.rows("UPDATE job_versions SET state='APPROVED',approved_at=now(),approved_by=$4 WHERE org_id=$1 AND job_id=$2 AND version=$3", [org, target, job.latest_version, user.id]);
      await q.rows("UPDATE jobs SET status='ACTIVE',active_version=latest_version WHERE org_id=$1 AND id=$2", [org, target]);
    } else if ((action === 'pause' && job.status === 'ACTIVE') || (action === 'close' && job.status !== 'CLOSED')) {
      await q.rows('UPDATE jobs SET status=$3 WHERE org_id=$1 AND id=$2', [org, target, action === 'pause' ? 'PAUSED' : 'CLOSED']);
      await invalidateJob(q, org, target);
    } else if (action === 'resume' && job.status === 'PAUSED' && new Date(job.valid_until) > new Date()) {
      await q.rows("UPDATE jobs SET status='ACTIVE' WHERE org_id=$1 AND id=$2", [org, target]);
    } else throw new ApiError(409, 'Thao tác không phù hợp với trạng thái hiện tại.');
    await audit(q, org, user.id, 'JOB_' + action.toUpperCase(), target, { version: job.latest_version });
    return { id: target };
  });
}

export const eventSchema = z.object({
  external_id: z.string().min(1).max(500), external_user: z.string().min(1).max(500),
  kind: z.enum(['MESSAGE','COMMENT','ECHO','DELIVERY','READ','MANUAL','IGNORED']),
  text: z.string().max(4000).default(''), attachment: z.boolean().default(false),
  occurred_at: z.iso.datetime({ offset: true }).refine((value) => Number.isFinite(Date.parse(value))),
  thread_key: z.string().min(1).max(500).optional(), job_id: z.string().max(100).optional(),
  post_id: z.string().max(500).optional(), demo_name: z.string().max(100).optional(),
  fault: z.enum(['AI_TIMEOUT','SEND_TIMEOUT','TOKEN_EXPIRED','RATE_LIMIT']).optional(),
});
export type Event = z.infer<typeof eventSchema>;
export interface Work {
  type: 'AI' | 'SEND' | 'PUBLISH'; connection: string; actor: string; conversation?: string; post?: string;
  revision?: number; job?: string | null; version?: number; payload?: Row; due?: Date; status?: 'PENDING' | 'DRAFT';
}
export async function enqueue(q: Query, org: string, work: Work) {
  const key = id();
  await q.rows(`INSERT INTO outbox(org_id,id,type,connection_id,conversation_id,post_id,revision,job_id,job_version,actor,payload,due_at,status)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [org, key, work.type, work.connection, work.conversation ?? null,
    work.post ?? null, work.revision ?? null, work.job ?? null, work.version ?? null, work.actor,
    JSON.stringify(work.payload ?? {}), work.due ?? new Date(), work.status ?? 'PENDING']);
  return key;
}
export async function handoff(q: Query, org: string, thread: Row, reason: string, actor = 'SYSTEM') {
  if (thread.status === 'HUMAN_ACTIVE' || thread.status === 'CLOSED') return thread;
  await invalidateConversation(q, org, thread.id, reason);
  let current = required(await q.one("UPDATE conversations SET status='HANDOFF_PENDING',revision=revision+1,updated_at=now() WHERE org_id=$1 AND id=$2 RETURNING *", [org, thread.id]));
  if (!current.assignee_id) {
    const job = await activeJob(q, org, thread.job_id);
    const employee = await assignmentChoice(q, org, job?.facts.area ?? null, thread.job_id);
    if (employee) {
      await assign(q, org, thread.application_id, employee, actor);
      current = required(await q.one('SELECT * FROM conversations WHERE org_id=$1 AND id=$2', [org, thread.id]));
    }
  }
  await addTask(q, org, current.application_id, 'Tiếp nhận hội thoại cần nhân viên', 'HANDOFF', new Date(), 2);
  await audit(q, org, actor, 'HANDOFF_REQUESTED', thread.id, { reason });
  return current;
}
export async function stopContact(q: Query, org: string, candidate: string, actor: string) {
  await q.rows('UPDATE candidates SET opted_out_at=COALESCE(opted_out_at,now()) WHERE org_id=$1 AND id=$2', [org, candidate]);
  await q.rows('UPDATE consents SET revoked_at=now() WHERE org_id=$1 AND candidate_id=$2 AND revoked_at IS NULL', [org, candidate]);
  await q.rows(`UPDATE outbox SET status='BLOCKED',reason='OPTED_OUT',finished_at=now(),payload='{}'
    WHERE org_id=$1 AND conversation_id IN (SELECT id FROM conversations WHERE org_id=$1 AND candidate_id=$2)
      AND status IN ('PENDING','DRAFT')`, [org, candidate]);
  await q.rows(`UPDATE tasks SET status='CANCELLED' WHERE org_id=$1 AND status='OPEN' AND kind IN ('CONTACT','FOLLOWUP','HANDOFF')
    AND application_id IN (SELECT id FROM applications WHERE org_id=$1 AND candidate_id=$2)`, [org, candidate]);
  await q.rows(`UPDATE conversations SET status='PAUSED',revision=revision+1,updated_at=now()
    WHERE org_id=$1 AND candidate_id=$2 AND status<>'CLOSED'`, [org, candidate]);
  await audit(q, org, actor, 'CONTACT_OPT_OUT', candidate);
}

export async function ingest(db: Database, org: string, connectionId: string, input: Event, debounceMs = 700) {
  const event = eventSchema.parse(input);
  const occurred = new Date(event.occurred_at);
  return db.transaction(async (q) => {
    await lockOrg(q, org);
    const connection = required(await q.one('SELECT * FROM connections WHERE org_id=$1 AND id=$2', [org, connectionId]));
    const eventBody = { kind: event.kind, attachment: event.attachment, post_id: event.post_id };
    const inserted = await q.one(`INSERT INTO inbound_events(org_id,connection_id,external_id,type,body,occurred_at)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING external_id`,
      [org, connectionId, event.external_id, event.kind, JSON.stringify(eventBody), occurred]);
    if (!inserted) return { duplicate: true };
    const demo = connection.provider === 'DEMO';
    if (event.kind === 'ECHO') {
      const matched = await q.one(`SELECT id,type,conversation_id FROM outbox WHERE org_id=$1 AND connection_id=$2
        AND provider_id=$3 AND status='SENT'`, [org, connectionId, event.external_id]);
      await audit(q, org, 'CONNECTOR', matched ? 'OUTBOUND_ECHO' : 'NATIVE_ECHO', matched?.conversation_id, { connection: connectionId });
      return { ignored: true };
    }
    if (['READ','DELIVERY','IGNORED','MANUAL'].includes(event.kind)) {
      await audit(q, org, 'CONNECTOR', 'EVENT_' + event.kind, connectionId);
      return { ignored: true };
    }
    const key = event.kind === 'COMMENT' ? 'can_receive_comments' : 'can_receive_messages';
    if (!connection.capabilities?.[key]?.enabled) {
      await audit(q, org, 'CONNECTOR', 'INBOUND_CAPABILITY_BLOCKED', connectionId, { capability: key });
      return { ignored: true };
    }
    const kind = event.kind;
    const threadKey = event.thread_key ?? event.external_user;
    const sourceIdentity = !demo && kind === 'COMMENT' ? 'comment:' + event.external_user : event.external_user;
    let thread = await q.one('SELECT * FROM conversations WHERE org_id=$1 AND connection_id=$2 AND kind=$3 AND thread_key=$4', [org, connectionId, kind, threadKey]);
    if (!thread) {
      let candidate = (await q.one('SELECT candidate_id FROM identities WHERE org_id=$1 AND connection_id=$2 AND external_id=$3', [org, connectionId, sourceIdentity]))?.candidate_id;
      if (!candidate) {
        candidate = id();
        await q.rows('INSERT INTO candidates(org_id,id,name) VALUES($1,$2,$3)', [org, candidate, demo && event.demo_name ? redact(event.demo_name) : 'Ứng viên ' + candidate.slice(0, 5).toUpperCase()]);
        await q.rows('INSERT INTO identities(org_id,connection_id,external_id,candidate_id) VALUES($1,$2,$3,$4)', [org, connectionId, sourceIdentity, candidate]);
      }
      const mapped = event.post_id ? await q.one('SELECT job_id FROM posts WHERE org_id=$1 AND connection_id=$2 AND external_post_id=$3', [org, connectionId, event.post_id]) : undefined;
      const selected = demo && event.job_id ? await q.one('SELECT id FROM jobs WHERE org_id=$1 AND id=$2', [org, event.job_id]) : undefined;
      const job = mapped?.job_id ?? selected?.id ?? null;
      let app = await q.one(`SELECT id,assignee_id FROM applications WHERE org_id=$1 AND candidate_id=$2 AND job_id IS NOT DISTINCT FROM $3::text
        AND status NOT IN ('WITHDRAWN','CLOSED','STARTED') ORDER BY created_at DESC LIMIT 1`, [org, candidate, job]);
      if (!app) {
        const appId = id();
        app = await q.one(`INSERT INTO applications(org_id,id,candidate_id,job_id,source,status)
          VALUES($1,$2,$3,$4,$5,'NEW') RETURNING id,assignee_id`, [org, appId, candidate, job, demo ? 'Facebook · Demo' : 'Facebook']);
        await stage(q, org, appId, 'NEW');
      }
      thread = await q.one(`INSERT INTO conversations(org_id,id,connection_id,candidate_id,recipient,kind,thread_key,job_id,application_id,assignee_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [org, id(), connectionId, candidate,
        kind === 'COMMENT' ? threadKey : event.external_user, kind, threadKey, job, required(app).id, app?.assignee_id ?? null]);
    }
    const current = required(thread);
    const candidate = required(await q.one('SELECT * FROM candidates WHERE org_id=$1 AND id=$2', [org, current.candidate_id]));
    const privateMessage = kind === 'MESSAGE';
    const received = fold(event.text.trim());
    const stop = /^(?:stop|ngung lien he|dung lien he|khong lien he|huy dang ky)\b/.test(received);
    const senderTimeValid = occurred.getTime() <= Date.now() + 5_000;
    const newer = senderTimeValid && (!current.last_interaction_at || occurred >= new Date(current.last_interaction_at));
    const timely = senderTimeValid && Date.now() - occurred.getTime() < 24 * 3_600_000;
    const phone = privateMessage ? phoneIn(event.text) : undefined;
    const normalized = phone ? normalizePhone(phone) : null;
    const promptVerified = current.consent_prompt_at && occurred > new Date(current.consent_prompt_at);
    const callOptIn = privateMessage && timely && newer && promptVerified && !candidate.opted_out_at
      && /^dong y goi\b/.test(received) && normalized;
    const followupOptIn = privateMessage && timely && newer && !candidate.opted_out_at && /^dong y nhac lich\b/.test(received)
      && await q.one(`SELECT id FROM messages WHERE org_id=$1 AND conversation_id=$2 AND direction='OUTBOUND'
        AND body=$3 AND event_at <= $4 ORDER BY event_at DESC LIMIT 1`, [org, current.id, FOLLOWUP_NOTICE, occurred]);
    const body = redact(event.text) || (event.attachment ? 'Tệp hoặc nội dung đa phương tiện' : 'Tin nhắn');
    await q.rows(`INSERT INTO messages(org_id,id,conversation_id,direction,actor,body,external_id,demo,event_at)
      VALUES($1,$2,$3,'INBOUND','CANDIDATE',$4,$5,$6,$7)`, [org, id(), current.id, body, event.external_id, demo, occurred]);
    if (stop) await stopContact(q, org, current.candidate_id, 'CANDIDATE');
    if (callOptIn || followupOptIn) {
      await q.rows(`INSERT INTO consents(org_id,id,candidate_id,purpose,notice,source_event,granted_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [org, id(), current.candidate_id, callOptIn ? 'RECRUITING_CALL' : 'APPOINTMENT_REMINDER',
        callOptIn ? CONSENT_NOTICE : FOLLOWUP_NOTICE, event.external_id, occurred]);
      if (callOptIn) {
        await q.rows('UPDATE candidates SET phone=$3,phone_original=$4 WHERE org_id=$1 AND id=$2', [org, current.candidate_id, normalized, phone]);
        const app = required(await q.one('SELECT status FROM applications WHERE org_id=$1 AND id=$2', [org, current.application_id]));
        if (['NEW','CONSULTING','CONTACT_REQUESTED'].includes(app.status)) await stage(q, org, current.application_id, 'CONTACT_REQUESTED');
        await handoff(q, org, current, 'CONTACT_CONSENT');
        await addTask(q, org, current.application_id, 'Gọi ứng viên theo mục đích đã đồng ý', 'CONTACT', new Date(), 3);
      }
      await audit(q, org, 'CANDIDATE', 'CONSENT_RECORDED', current.candidate_id, { purpose: callOptIn ? 'RECRUITING_CALL' : 'APPOINTMENT_REMINDER' });
    }
    if (newer) {
      await invalidateConversation(q, org, current.id, 'NEW_INBOUND');
      const updated = required(await q.one(`UPDATE conversations SET revision=revision+1,unread=true,snippet=$3,updated_at=now(),
        last_interaction_at=$4,last_interaction_event=$5 WHERE org_id=$1 AND id=$2 RETURNING *`,
        [org, current.id, body.slice(0, 220), occurred, event.external_id]));
      if (!stop && !callOptIn && !followupOptIn && !candidate.opted_out_at && updated.status === 'BOT_ACTIVE' && connection.mode !== 'MANUAL') {
        await enqueue(q, org, { type: 'AI', connection: connectionId, conversation: current.id, revision: updated.revision, actor: 'BOT',
          job: updated.job_id, due: new Date(Date.now() + debounceMs), payload: { attachment: event.attachment, fault: demo ? event.fault : undefined } });
      }
    }
    await audit(q, org, 'CONNECTOR', 'INBOUND_RECEIVED', current.id, { kind, late: !newer });
    return { conversation_id: current.id, application_id: current.application_id };
  });
}

export async function takeConversation(db: Database, user: User, target: string, action: string) {
  operators(user);
  const org = user.org_id;
  return db.transaction(async (q) => {
    await lockOrg(q, org);
    const thread = await conversation(q, user, target);
    if (action === 'read') {
      await q.rows('UPDATE conversations SET unread=false WHERE org_id=$1 AND id=$2', [org, target]);
      return { ok: true };
    }
    if (action === 'resume') {
      const candidate = required(await q.one('SELECT opted_out_at,redacted_at FROM candidates WHERE org_id=$1 AND id=$2', [org, thread.candidate_id]));
      if (candidate.opted_out_at || candidate.redacted_at) throw new ApiError(409, 'Ứng viên đã ngừng liên hệ.');
    }
    const status = action === 'takeover' ? 'HUMAN_ACTIVE' : action === 'resume' ? 'BOT_ACTIVE' : action === 'close' ? 'CLOSED' : 'PAUSED';
    if (action === 'takeover' && thread.status === 'HUMAN_ACTIVE' && thread.owner_id !== user.id) throw new ApiError(409, 'Một nhân viên khác đang tiếp quản.');
    if (action === 'takeover' && !thread.assignee_id) await assign(q, org, thread.application_id, user.id, user.id);
    await invalidateConversation(q, org, target, 'CONVERSATION_CHANGED');
    await q.rows('UPDATE conversations SET status=$3,owner_id=$4,revision=revision+1,updated_at=now() WHERE org_id=$1 AND id=$2',
      [org, target, status, status === 'HUMAN_ACTIVE' ? user.id : null]);
    await audit(q, org, user.id, 'CONVERSATION_' + action.toUpperCase(), target);
    return { ok: true };
  });
}
