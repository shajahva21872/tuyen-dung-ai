import type { Database } from './db';
import type { User } from './core';
import { ApiError } from './core';

export async function reporting(db: Database, user: User, days: number, fromInput?: string, toInput?: string) {
  const until = toInput ? new Date(toInput + 'T00:00:00+07:00') : new Date();
  const base = new Date(until);
  base.setUTCDate(base.getUTCDate() - days);
  const from = fromInput ? new Date(fromInput + 'T00:00:00+07:00') : base;
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(until.getTime()) || from >= until || until.getTime() - from.getTime() > 366 * 86400000) {
    throw new ApiError(400, 'Khoảng báo cáo không hợp lệ.');
  }
  const scope = [user.org_id, user.role, user.id, from, until];
  const cohort = `WITH cohort AS (
    SELECT a.* FROM applications a JOIN candidates c ON c.org_id=a.org_id AND c.id=a.candidate_id
    WHERE a.org_id=$1 AND ($2<>'RECRUITER' OR a.assignee_id=$3) AND a.created_at >= $4 AND a.created_at < $5 AND c.redacted_at IS NULL
  )`;
  const counts = await db.one(cohort + ` SELECT count(DISTINCT a.candidate_id)::int AS unique_people,count(*)::int AS applications,
      count(DISTINCT a.candidate_id) FILTER (WHERE EXISTS (SELECT 1 FROM consents s WHERE s.org_id=a.org_id AND s.candidate_id=a.candidate_id
        AND s.purpose='RECRUITING_CALL' AND s.granted_at >= a.created_at AND s.granted_at<$5 AND (s.revoked_at IS NULL OR s.revoked_at >= $5)))::int AS consent,
      count(*) FILTER (WHERE progress.contacted)::int AS contacted,
      count(*) FILTER (WHERE progress.appointment)::int AS appointments,
      count(*) FILTER (WHERE progress.interviewed)::int AS interviewed,
      count(*) FILTER (WHERE progress.hired)::int AS hired,
      count(*) FILTER (WHERE progress.started)::int AS started FROM cohort a
      LEFT JOIN LATERAL (SELECT bool_or(status='CONTACTED') AS contacted, bool_or(status='APPOINTMENT') AS appointment,
        bool_or(status='INTERVIEWED') AS interviewed,bool_or(status='HIRED') AS hired,bool_or(status='STARTED') AS started
        FROM application_history h WHERE h.org_id=a.org_id AND h.application_id=a.id AND h.changed_at<$5) progress ON true`, scope);
  const source = await db.rows(cohort + ' SELECT source,count(*)::int AS count FROM cohort GROUP BY source ORDER BY count DESC', scope);
  const series = await db.rows(cohort + ` SELECT d::date::text AS day, COALESCE(a.count,0)::int AS count,COALESCE(a.people,0)::int AS people
    FROM generate_series(date_trunc('day',$4::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh'),date_trunc('day',($5::timestamptz-interval '1 millisecond') AT TIME ZONE 'Asia/Ho_Chi_Minh'),interval '1 day') d
    LEFT JOIN (SELECT date_trunc('day',created_at AT TIME ZONE 'Asia/Ho_Chi_Minh') AS day,count(*)::int AS count,
    count(DISTINCT candidate_id)::int AS people FROM cohort GROUP BY 1) a ON a.day=d ORDER BY d`, scope);
  const inbox = await db.one(`SELECT count(*)::int AS threads,
    count(*) FILTER (WHERE unread AND status <> 'CLOSED')::int AS waiting,
    count(*) FILTER (WHERE status='HANDOFF_PENDING')::int AS handoff
    FROM conversations WHERE org_id=$1 AND ($2<>'RECRUITER' OR assignee_id=$3)`, scope.slice(0, 3));
  const ops = await db.one(`SELECT
    (SELECT count(*)::int FROM outbox WHERE org_id=$1 AND status='BLOCKED' AND created_at >= $2 AND created_at < $3) AS blocked,
    (SELECT count(*)::int FROM outbox WHERE org_id=$1 AND status='DELIVERY_UNKNOWN') AS unknown,
    (SELECT count(*)::int FROM connections WHERE org_id=$1 AND (status<>'CONNECTED' OR blocked_until>now())) AS connection_errors,
    (SELECT COALESCE(sum(tokens),0)::int FROM ai_usage WHERE org_id=$1 AND created_at >= $2 AND created_at < $3) AS tokens,
    (SELECT COALESCE(sum((GREATEST(input_tokens-cached_tokens,0)*0.40+cached_tokens*0.10+output_tokens*1.60)/1000000),0)::float
      FROM ai_usage WHERE org_id=$1 AND provider='OPENAI' AND created_at >= $2 AND created_at < $3) AS ai_estimated_usd,
    (SELECT count(*)::int FROM ai_usage WHERE org_id=$1 AND provider='OPENAI' AND created_at >= $2 AND created_at < $3) AS ai_calls,
    (SELECT count(*)::int FROM posts WHERE org_id=$1 AND status='SCHEDULED') AS scheduled`, [user.org_id, from, until]);
  const response = await db.one(`SELECT round(avg(extract(epoch FROM (outbound.at-inbound.at))))::int AS seconds
    FROM conversations c JOIN LATERAL (SELECT min(event_at) AS at FROM messages WHERE org_id=c.org_id AND conversation_id=c.id AND direction='INBOUND') inbound ON true
    JOIN LATERAL (SELECT min(event_at) AS at FROM messages WHERE org_id=c.org_id AND conversation_id=c.id AND direction='OUTBOUND' AND event_at>=inbound.at) outbound ON true
    WHERE c.org_id=$1 AND ($2<>'RECRUITER' OR c.assignee_id=$3) AND inbound.at >= $4 AND inbound.at < $5 AND outbound.at<$5`, scope);
  const jobs = await db.one(`SELECT count(*)::int AS active FROM jobs j JOIN job_versions v ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.active_version
    WHERE j.org_id=$1 AND j.status='ACTIVE' AND v.state='APPROVED' AND v.valid_from<=now() AND v.valid_until>now()`, [user.org_id]);
  return { from, until, counts, source, series, inbox, ops: user.role === 'RECRUITER' ? null : ops, response_seconds: response?.seconds ?? null, active_jobs: jobs?.active ?? 0 };
}
