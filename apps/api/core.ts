import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Query } from './db';

export const id = () => randomUUID();
export const sha = (value: string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export const VN_TZ = 'Asia/Ho_Chi_Minh';
export const ROLES = ['OWNER', 'MANAGER', 'RECRUITER', 'VIEWER'] as const;
export type User = { id: string; org_id: string; name: string; role: typeof ROLES[number]; org_name: string };
export type Actor = User['role'] | 'BOT' | 'FOLLOWUP' | 'HANDOFF';
export const DEMO_CAPABILITIES = Object.fromEntries(
  ['can_publish','can_receive_messages','can_reply_messages','can_receive_comments','can_reply_comments','can_private_reply','can_send_followup']
    .map((key) => [key, { enabled: key !== 'can_private_reply', reason: key === 'can_private_reply' ? 'DEMO_UNSUPPORTED' : 'DEMO_ONLY' }]),
);
export const CONSENT_NOTICE = 'Bạn có đồng ý cho đội tuyển dụng lưu số điện thoại và gọi để trao đổi về việc làm bạn đang quan tâm không? Nếu đồng ý, hãy nhắn “Đồng ý gọi” kèm số điện thoại. Bạn có thể rút lại bằng cách nhắn “Ngừng liên hệ”.';
export const FOLLOWUP_NOTICE = 'Nếu bạn muốn nhận một lời nhắc về lịch hẹn trong cuộc trò chuyện này, hãy nhắn “Đồng ý nhắc lịch”. Bạn có thể rút lại bằng cách nhắn “Ngừng liên hệ”.';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function required<T>(value: T | undefined | null, message = 'Không tìm thấy dữ liệu.'): T {
  if (value == null) throw new ApiError(404, message);
  return value;
}
export function role(user: User, ...allowed: User['role'][]) {
  if (!allowed.includes(user.role)) throw new ApiError(403, 'Bạn không có quyền thực hiện thao tác này.');
}
export const managers = (user: User) => role(user, 'OWNER', 'MANAGER');
export const operators = (user: User) => role(user, 'OWNER', 'MANAGER', 'RECRUITER');

export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
export function passwordMatches(password: string, stored: string) {
  const [salt, hex] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hex, 'hex'));
}
export function cipher(value: string, key: string, context: string) {
  const bytes = Buffer.from(key, 'base64');
  if (bytes.length !== 32) throw new ApiError(503, 'Kho khóa mã hóa chưa được cấu hình.');
  const iv = randomBytes(12);
  const instance = createCipheriv('aes-256-gcm', bytes, iv);
  instance.setAAD(Buffer.from(context));
  return [iv, Buffer.concat([instance.update(value, 'utf8'), instance.final()]), instance.getAuthTag()]
    .map((part) => part.toString('base64url')).join('.');
}
export function decipher(value: string, key: string, context: string) {
  const [iv, data, tag] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const instance = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  instance.setAAD(Buffer.from(context));
  instance.setAuthTag(tag);
  return Buffer.concat([instance.update(data), instance.final()]).toString('utf8');
}
export function fold(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');
}
export function normalizePhone(value: string) {
  const digits = value.replace(/[^\d+]/g, '');
  const local = digits.replace(/^(\+84|84)/, '0');
  return /^0[35789]\d{8}$/.test(local) ? '+84' + local.slice(1) : null;
}
export const phoneIn = (value: string) => value.match(/(?:\+84|84|0)(?:[ .-]?\d){9}(?!\d)/)?.[0];
export const redact = (value: string) => value.replace(/(?<!\d)(?:\+84|84|0)(?:[ .-]?\d){9}(?!\d)/g, '[đã ẩn số liên hệ]').replace(/(?<![\d.])(?:\d[ -]?){11,}\d(?!\d)/g, '[đã ẩn số định danh]').replace(/\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[đã ẩn email]');
export const text = (max = 250) => z.string().trim().min(1).max(max);
export const nullable = (max = 250) => text(max).nullish().transform((value) => value ?? null);
export const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
const amount = z.number().int().nonnegative().max(1_000_000_000).nullish().transform((value) => value ?? null);
export const factsSchema = z.object({
  title: text(120), enterprise: text(), factory: nullable(), agency: nullable(), description: nullable(2000),
  address: nullable(), area: nullable(), shift: nullable(), contract: nullable(), quantity: amount,
  recruiter: nullable(), source: text(), verified_on: z.iso.date().nullish(), base_salary: amount, allowance: amount,
  bonus: amount, overtime: amount, total_min: amount, total_max: amount, conditions: nullable(500),
  tax: z.enum(['GROSS','NET']).nullish(), unit: z.enum(['HOUR','DAY','MONTH']).nullish(),
  meals: nullable(), housing: nullable(), shuttle: nullable(), deductions: nullable(), documents: nullable(),
  meeting_location: nullable(), contact: nullable(),
}).superRefine((facts, ctx) => {
  if (facts.total_min != null && facts.total_max != null && facts.total_min > facts.total_max) {
    ctx.addIssue({ code: 'custom', path: ['total_max'], message: 'Mức tối đa phải lớn hơn hoặc bằng mức tối thiểu.' });
  }
  if ([facts.base_salary, facts.allowance, facts.bonus, facts.overtime, facts.total_min, facts.total_max].some((value) => value != null) && !facts.unit) {
    ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Chọn kỳ lương khi nhập dữ kiện thu nhập.' });
  }
});
export type Facts = z.infer<typeof factsSchema>;
export const jobInput = z.object({ code: text(32), facts: factsSchema, valid_from: instant, valid_until: instant, expected_version: z.number().int().min(1).optional() })
  .refine((value) => value.valid_until > value.valid_from, { message: 'Ngày hết hạn phải sau ngày bắt đầu.' });
export const STAGES = ['NEW','CONSULTING','CONTACT_REQUESTED','ASSIGNED','CONTACTED','APPOINTMENT','INTERVIEWED','HIRED','STARTED','WITHDRAWN','CLOSED'] as const;

export async function audit(q: Query, org: string, actor: string, action: string, resource?: string, detail: Record<string, unknown> = {}) {
  await q.rows('INSERT INTO audit(org_id,actor,action,resource_id,detail) VALUES($1,$2,$3,$4,$5)', [org, actor, action, resource ?? null, JSON.stringify(detail)]);
}
export async function lockOrg(q: Query, org: string) {
  return required(await q.one('SELECT * FROM organizations WHERE id=$1 FOR UPDATE', [org]));
}
export async function activeJob(q: Query, org: string, job: string | null | undefined) {
  if (!job) return undefined;
  return q.one<{ id: string; version: number; facts: Facts; valid_until: Date; [key: string]: any }>(
    `SELECT j.id,j.code,v.version,v.facts,v.valid_until FROM jobs j JOIN job_versions v
     ON v.org_id=j.org_id AND v.job_id=j.id AND v.version=j.active_version
     WHERE j.org_id=$1 AND j.id=$2 AND j.status='ACTIVE' AND v.state='APPROVED'
       AND v.valid_from<=now() AND v.valid_until>now()`, [org, job]);
}
