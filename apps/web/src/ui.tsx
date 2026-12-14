import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowDown, ArrowUpRight, ChevronDown, Inbox as InboxIcon, LoaderCircle, X } from 'lucide-react';

export type Row = Record<string, any>;
export type Session = { id: string; org_id: string; name: string; role: string; org_name: string };
export type AppConfig = { demo: boolean; facebook: boolean; worker: string };
export type Notify = (message: string, bad?: boolean) => void;
export const manager = (user: Session) => ['OWNER','MANAGER'].includes(user.role);
export const number = (value?: number | null) => new Intl.NumberFormat('vi-VN').format(value ?? 0);
export const vnDate = (value?: string | Date | null, time = false) => value
  ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...(time ? { dateStyle: 'short', timeStyle: 'short' } : { day: '2-digit', month: '2-digit', year: 'numeric' }) }).format(new Date(value)) : '—';
export const vnClock = (value?: string | Date) => value ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '—';
export function vnInput(value: string | Date = new Date()) {
  const ms = new Date(value).getTime() + 7 * 3_600_000;
  return new Date(ms).toISOString().slice(0, 16);
}
export const vnISO = (value: string) => new Date(value + ':00+07:00').toISOString();
export const initials = (value: string) => value.trim().split(/\s+/).slice(-2).map((word) => word[0]).join('').toUpperCase() || 'UV';
export const roleNames: Record<string, string> = { OWNER: 'Chủ tổ chức', MANAGER: 'Quản lý tuyển dụng', RECRUITER: 'Nhân viên tuyển dụng', VIEWER: 'Người xem báo cáo' };
export const stageNames: Record<string, string> = {
  NEW: 'Mới', CONSULTING: 'Đang tư vấn', CONTACT_REQUESTED: 'Yêu cầu liên hệ', ASSIGNED: 'Đã phân công',
  CONTACTED: 'Đã liên hệ', APPOINTMENT: 'Có lịch hẹn', INTERVIEWED: 'Đã phỏng vấn', HIRED: 'Đã nhận việc',
  STARTED: 'Đã bắt đầu làm', WITHDRAWN: 'Đã rút', CLOSED: 'Đã đóng',
};
export const names: Record<string, string> = {
  ...stageNames, DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ duyệt', ACTIVE: 'Đang tuyển', PAUSED: 'Đã tạm dừng',
  EXPIRED: 'Hết hạn', BOT_ACTIVE: 'AI hỗ trợ', HANDOFF_PENDING: 'Chờ nhân viên', HUMAN_ACTIVE: 'Nhân viên xử lý',
  MESSAGE: 'Tin nhắn', COMMENT: 'Bình luận', MANUAL: 'Thủ công', ASSISTED: 'AI soạn nháp', AUTO: 'Tự động',
  CONNECTED: 'Đã kết nối', NOT_CONFIGURED: 'Chưa cấu hình', PENDING_APPROVAL: 'Chờ duyệt', TOKEN_EXPIRED: 'Token hết hạn',
  LIMITED: 'Giới hạn', ERROR: 'Lỗi', MANUAL_ONLY: 'Chỉ thủ công', APPROVED: 'Đã duyệt', SCHEDULED: 'Đã lên lịch',
  PUBLISHING: 'Đang đăng', PUBLISHED: 'Đã đăng', FAILED: 'Thất bại', DELIVERY_UNKNOWN: 'Cần đối soát', CANCELLED: 'Đã hủy',
  PENDING: 'Đang chờ gửi', SENDING: 'Đang gửi', SENT: 'Đã gửi', BLOCKED: 'Đã chặn', PROPOSED: 'Đề xuất',
  CONFIRMED: 'Đã xác nhận', COMPLETED: 'Hoàn tất', NO_SHOW: 'Vắng mặt', OWNER: 'Chủ tổ chức', MANAGER: 'Quản lý', RECRUITER: 'Tuyển dụng', VIEWER: 'Xem báo cáo',
};
export const reasons: Record<string, string> = {
  JOB_CHANGED: 'Đơn tuyển đã thay đổi', JOB_VERSION_CHANGED_OR_INACTIVE: 'Đơn đã đổi phiên bản hoặc hết hiệu lực',
  PAGE_STOPPED: 'Trang đã dừng gửi', AUTOMATION_DISABLED: 'Chế độ tự động đã tắt', OPTED_OUT: 'Ứng viên đã ngừng liên hệ',
  WINDOW_CLOSED: 'Ngoài cửa sổ gửi', CAPABILITY_DENIED: 'Kênh chưa có quyền gửi', QUIET_HOURS: 'Trong giờ nghỉ',
  RATE_LIMIT: 'Nền tảng giới hạn tần suất', LOCAL_RATE_LIMIT: 'Đạt giới hạn tần suất nội bộ', TOKEN_EXPIRED: 'Token hết hạn, kết nối lại',
  DELIVERY_UNKNOWN: 'Chưa có xác nhận của kênh', NEW_INBOUND: 'Có tin đến mới', CONVERSATION_CHANGED: 'Hội thoại đã thay đổi',
  FOLLOWUP_NO_OPT_IN: 'Chưa có đồng ý nhắc lịch', PUBLISH_AUTOMATION_DISABLED: 'Chưa cấp quyền tự đăng',
  FOLLOWUP_CONTEXT_INVALID: 'Lịch hoặc đơn tuyển đã thay đổi', ORGANIZATION_STOPPED: 'Tổ chức đã dừng tự động',
  PAGE_SETTINGS_CHANGED: 'Cấu hình trang đã thay đổi', PENDING_APP_REVIEW: 'Chờ xét duyệt ứng dụng',
  WEBHOOK_SUBSCRIPTION_FAILED: 'Chưa đăng ký được webhook', CONTACT_CONSENT: 'Ứng viên xác nhận đồng ý gọi',
  MISSING_FACTS: 'Thiếu dữ kiện đã xác minh', HUMAN_REQUESTED: 'Ứng viên yêu cầu nhân viên', DEMO_ONLY: 'Quyền mô phỏng',
  DEMO_UNSUPPORTED: 'Chưa hỗ trợ mô phỏng', UNSUPPORTED_LIVE: 'Chưa mở trên nền tảng thật', OPERATOR_CONFIRMED_SCOPE: 'Phạm vi đã được người vận hành xác nhận',
  MISSING_SCOPE: 'Thiếu quyền được cấp', PROVIDER_REJECTED: 'Nền tảng từ chối', WORKER_INTERRUPTED: 'Worker bị gián đoạn',
};
export const tone = (state: string) => ['ACTIVE','CONNECTED','APPROVED','PUBLISHED','SENT','STARTED','CONFIRMED','COMPLETED'].includes(state) ? 'mint'
  : ['PENDING_REVIEW','HANDOFF_PENDING','PENDING_APPROVAL','TOKEN_EXPIRED','LIMITED','DELIVERY_UNKNOWN','PROPOSED','CONTACT_REQUESTED'].includes(state) ? 'amber'
    : ['BLOCKED','FAILED','ERROR','NO_SHOW'].includes(state) ? 'rose'
      : ['BOT_ACTIVE','SCHEDULED','PENDING','APPOINTMENT','HIRED','AUTO','ASSISTED','CONSULTING','ASSIGNED'].includes(state) ? 'violet'
        : ['HUMAN_ACTIVE','CONTACTED','INTERVIEWED'].includes(state) ? 'blue' : 'gray';
export function Badge({ state, children, color }: { state?: string; children?: ReactNode; color?: string }) {
  return <span className={'badge badge-' + (color ?? tone(state ?? ''))}><span className="status-dot" />{children ?? names[state ?? ''] ?? state}</span>;
}
export function Avatar({ name, seed = 0, size = '' }: {name: string; seed?: number; size?: string}) {
  return <span className={'avatar avatar-' + (Math.abs(seed) % 5) + ' ' + size}>{initials(name)}</span>;
}
export async function api<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api' + url, {
    method, credentials: 'same-origin', headers: { 'X-Recruitment-Request': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    const error = new Error(value.error ?? 'Không thể kết nối máy chủ.');
    if (response.status === 401) error.name = 'AuthenticationError';
    throw error;
  }
  return response.json();
}
export function useData<T>(url: string | null, refresh = 0) {
  const [record, setRecord] = useState<{ url: string; data: T } | null>(null);
  const [problem, setProblem] = useState<{ url: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    let active = true;
    api<T>(url).then((data) => {
      if (active) { setRecord({ url, data }); setProblem(null); }
    }).catch((error: Error) => {
      if (active) setProblem({ url, message: error.message });
    });
    return () => { active = false; };
  }, [url, refresh, attempt]);
  return { data: record?.url === url ? record?.data : undefined, error: problem?.url === url ? problem?.message : undefined, retry: () => setAttempt((value) => value + 1) };
}
export function DataState({ error, retry }: { error?: string; retry?: () => void }) {
  return error ? <div className="empty error-state"><AlertCircle size={24} /><strong>{error}</strong>{retry && <button className="button" onClick={retry}>Thử lại</button>}</div>
    : <div className="empty loading" role="status"><LoaderCircle size={23} className="spin" /> Đang tải dữ liệu…</div>;
}
export function Empty({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="empty"><span className="empty-icon"><InboxIcon size={21} /></span><strong>{title}</strong>{description && <p>{description}</p>}{action}</div>;
}
export function Header({ title, description, actions }: {title: string; description?: string; actions?: ReactNode}) {
  return <div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}
export function CardHeader({ title, description, action }: {title: string; description?: string; action?: ReactNode}) {
  return <div className="card-header"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>;
}
export function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className="text-link">{children}<ArrowUpRight size={15} /></a>;
}
export function Field({ label, children, wide, hint }: {label: string; children: ReactNode; wide?: boolean; hint?: string}) {
  return <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function Modal({ title, children, close, wide }: {title: string; children: ReactNode; close: () => void; wide?: boolean}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className={'modal card' + (wide ? ' modal-wide' : '')} role="dialog" aria-modal aria-label={title}>
      <div className="modal-heading"><h2>{title}</h2><button className="icon-button" type="button" aria-label="Đóng" onClick={close}><X size={20} /></button></div>{children}
    </section>
  </div>;
}
export function Form({ children, onSave, label = 'Lưu thay đổi', cancel }: {
  children: ReactNode; onSave: (data: FormData) => Promise<void>; label?: string; cancel?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try { await onSave(data); } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="form">
    <div className="form-grid">{children}</div>
    {error && <p role="alert" className="form-error"><AlertCircle size={16} /> {error}</p>}
    <div className="form-actions">{cancel && <button type="button" className="button" onClick={cancel}>Hủy</button>}
      <button type="submit" className="button primary" disabled={busy}>{busy && <LoaderCircle className="spin" size={15} />}{label}</button></div>
  </form>;
}
export function Select({ value, setValue, options, label }: { value: string; setValue: (value: string) => void; options: [string,string][]; label: string }) {
  return <div className="select-wrap"><select aria-label={label} value={value} onChange={(event) => setValue(event.target.value)}>
    {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select><ChevronDown size={14} aria-hidden /></div>;
}
export function Pager({ count, suffix }: { count: number; suffix: string }) {
  return <div className="table-footer"><span>{number(count)} {suffix}</span><ArrowDown size={14} /></div>;
}
