import { VN_TZ } from './core';
import type { Row } from './db';

export const POLICY_VERSION = '2026-12-14.1';
export type Decision = { allowed: boolean; reason: string; policy_version: string };
const result = (allowed: boolean, reason: string): Decision => ({ allowed, reason, policy_version: POLICY_VERSION });
const vnHour = new Intl.DateTimeFormat('en-GB', { timeZone: VN_TZ, hour: 'numeric', hourCycle: 'h23' });
const vnWeekday = new Intl.DateTimeFormat('en-GB', { timeZone: VN_TZ, weekday: 'short' });
export const isQuiet = (date: Date, start: number, end: number) => {
  const hour = Number(vnHour.format(date));
  return start !== end && (start < end ? hour >= start && hour < end : hour >= start || hour < end);
};
export const vietnamDay = (date: Date) => new Intl.DateTimeFormat('fr-CA', { timeZone: VN_TZ, dateStyle: 'short' }).format(date);
export function eligibility(input: {
  org: Row; connection: Row; thread?: Row; work: Row; now: Date;
  currentVersion?: number; previousFollowup?: Date; followupCount?: number;
  consent?: boolean; optedOut?: boolean; appointmentValid?: boolean;
  authorizedHuman?: boolean; recentConnection?: number; recentTenant?: number; recentConversation?: number; recentProvider?: number;
}): Decision {
  const { org, connection, thread, work, now } = input;
  const publish = work.type === 'PUBLISH';
  const followup = work.actor === 'FOLLOWUP';
  const human = work.actor === 'HUMAN';
  const approvedDraft = work.actor === 'REVIEWED';
  const handoff = work.actor === 'HANDOFF';
  const automated = !human && !approvedDraft && !publish;
  if (connection.provider === 'FACEBOOK' && connection.token_expires_at && new Date(connection.token_expires_at) <= now) return result(false, 'TOKEN_EXPIRED');
  if (connection.status !== 'CONNECTED') return result(false, connection.status);
  if (connection.blocked_until && new Date(connection.blocked_until) > now) return result(false, 'RATE_LIMIT');
  if (connection.stopped) return result(false, 'PAGE_STOPPED');
  const capability = publish ? 'can_publish' : followup ? 'can_send_followup' : thread?.kind === 'COMMENT' ? 'can_reply_comments' : 'can_reply_messages';
  if (!connection.capabilities?.[capability]?.enabled) return result(false, 'CAPABILITY_DENIED');
  if (input.recentProvider! >= 200 || input.recentTenant! >= 60 || input.recentConnection! >= 30 || input.recentConversation! >= 6) return result(false, 'LOCAL_RATE_LIMIT');
  if (work.job_version != null && work.job_version !== input.currentVersion) return result(false, 'JOB_VERSION_CHANGED_OR_INACTIVE');
  if (publish) {
    if (!org.automation || !connection.publish_enabled) return result(false, 'PUBLISH_AUTOMATION_DISABLED');
    if (!input.currentVersion) return result(false, 'JOB_INACTIVE');
    if (now.getTime() - new Date(work.due_at).getTime() > 20 * 60_000) return result(false, 'PUBLISH_STALE');
    return result(true, 'APPROVED_SCHEDULE');
  }
  if (!thread || thread.revision !== work.revision || ['PAUSED','CLOSED'].includes(thread.status)) return result(false, 'CONVERSATION_CHANGED');
  if (input.optedOut) return result(false, 'OPTED_OUT');
  if (human && (!input.authorizedHuman || thread.status !== 'HUMAN_ACTIVE')) return result(false, 'HUMAN_OWNER_REQUIRED');
  if (approvedDraft && (thread.status !== 'BOT_ACTIVE' || connection.mode !== 'ASSISTED' || !input.authorizedHuman)) return result(false, 'DRAFT_REVIEW_INVALID');
  if (automated) {
    if (!org.automation || connection.mode !== 'AUTO') return result(false, 'AUTOMATION_DISABLED');
    if (handoff ? thread.status !== 'HANDOFF_PENDING' : thread.status !== 'BOT_ACTIVE') return result(false, 'BOT_INACTIVE');
  }
  const interaction = thread.last_interaction_at && new Date(thread.last_interaction_at);
  const elapsed = interaction ? now.getTime() - interaction.getTime() : Infinity;
  if (!thread.last_interaction_event || elapsed < 0 || elapsed >= 24 * 3_600_000) return result(false, 'WINDOW_CLOSED');
  const quiet = isQuiet(now, org.quiet_start, org.quiet_end);
  if (followup) {
    if (thread.kind !== 'MESSAGE' || !input.consent) return result(false, 'FOLLOWUP_NO_OPT_IN');
    if (!input.appointmentValid || !input.currentVersion) return result(false, 'FOLLOWUP_CONTEXT_INVALID');
    if (quiet) return result(false, 'QUIET_HOURS');
    if ((input.followupCount ?? 0) >= 1 || (input.previousFollowup && now.getTime() - input.previousFollowup.getTime() < 12 * 3_600_000)) return result(false, 'FOLLOWUP_LIMIT');
    if (now.getTime() - new Date(work.due_at).getTime() > 15 * 60_000) return result(false, 'FOLLOWUP_STALE');
  } else if (automated && quiet && !org.reply_at_night) return result(false, 'QUIET_HOURS');
  return result(true, thread.kind === 'COMMENT' ? 'PUBLIC_COMMENT_REPLY' : 'USER_MESSAGE_WINDOW');
}

export function weekLabel(date: Date) {
  return { day: vietnamDay(date), weekday: vnWeekday.format(date) };
}
