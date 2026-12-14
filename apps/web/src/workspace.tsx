import { useState } from 'react';
import { ArrowRight, ArrowUpRight, CalendarClock, ClipboardList, FileText, Link2, Plus, Radio, Rocket, Sparkles, UsersRound } from 'lucide-react';
import { Chart } from './dashboard';
import { api, Avatar, Badge, CardHeader, DataState, Empty, Field, Form, Header, manager, Modal, names, number, reasons, roleNames, Select, useData, vnDate, vnInput, vnISO, type AppConfig, type Notify, type Row, type Session } from './ui';
type Props = { user: Session; refresh: number; notify: Notify };

function base64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
    reader.readAsDataURL(file);
  });
}
export function Content({ user, refresh, notify }: Props) {
  const [load, setLoad] = useState(0);
  const [modal, setModal] = useState('');
  const [postId, setPostId] = useState(new URLSearchParams(location.search).get('post') ?? '');
  const [job, setJob] = useState('');
  const [style, setStyle] = useState('friendly');
  const [cta, setCta] = useState('message');
  const [draft, setDraft] = useState('');
  const [version, setVersion] = useState<number>();
  const [variants, setVariants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [publishSoon, setPublishSoon] = useState(false);
  const posts = useData<Row[]>('/posts', refresh + load);
  const jobs = useData<Row[]>('/jobs', refresh);
  const links = useData<Row[]>('/connections', refresh);
  const selected = posts.data?.find((item) => item.id === postId);
  const done = (message: string) => { setLoad((value) => value + 1); setModal(''); notify(message); };
  async function postAction(action: string, extra: Row = {}) {
    setBusy(true);
    try {
      await api('/posts/' + postId, 'PATCH', { action, ...extra });
      done(action === 'schedule' ? 'Đã lưu lịch đăng. Đang chờ kênh xác nhận.' : 'Đã cập nhật nội dung.');
    } catch (error) { notify((error as Error).message, true); }
    finally { setBusy(false); }
  }
  return <div className="stack"><Header title="Nội dung & lịch đăng" description="Tạo bản nháp từ đơn đã duyệt, xem trước và lên lịch đăng Facebook Page."
    actions={manager(user) && <button className="button primary" onClick={() => { setPostId(''); setJob(''); setDraft(''); setVariants([]); setVersion(undefined); setModal('create'); }}><Plus size={18} /> Tạo nội dung</button>} />
    <section className="card table-card"><CardHeader title="Nội dung tuyển dụng" />
      {!posts.data ? <DataState {...posts} /> : !posts.data.length ? <Empty title="Chưa có nội dung" /> : <div className="table-scroll"><table><thead><tr><th>Nội dung</th><th>Kênh</th><th>Phiên bản đơn</th><th>Trạng thái</th><th>Lịch đăng</th><th></th></tr></thead>
        <tbody>{posts.data.map((item, index) => <tr key={item.id}><td><div className="table-primary"><span className={'tile-icon tile-' + (index % 2 ? 'blue' : 'violet')}><FileText size={18} /></span>
          <span><button className="bare strong left" onClick={() => setPostId(item.id)}>{item.job_title}</button><small className="truncate">{item.content}</small></span></div></td>
          <td>{item.page_name}{item.provider === 'DEMO' && <small className="block muted">DEMO</small>}</td><td>v{item.job_version}</td><td><Badge state={item.status} />
            {item.reason && <small className="block muted">{reasons[item.reason] ?? item.reason}</small>}</td><td>{vnDate(item.scheduled_at, true)}</td>
          <td><button className="icon-button" aria-label="Xem nội dung" onClick={() => setPostId(item.id)}><ArrowUpRight size={17} /></button></td></tr>)}</tbody></table></div>}
    </section>
    {selected && !modal && <Modal title="Xem trước bài tuyển dụng" close={() => setPostId('')} wide><div className="modal-body stack tight">
      <div className="inline wrap"><Badge state={selected.status} /><span className="muted">{selected.page_name} · Phiên bản đơn {selected.job_version}</span></div>
      <div className="post-preview"><p>{selected.content}</p>{selected.asset_id && manager(user) && <img src={'/api/assets/' + selected.asset_id} alt="Ảnh bài tuyển dụng" />}</div>
      {selected.reason && <p className="form-error">{reasons[selected.reason] ?? selected.reason}</p>}
      {selected.status === 'PUBLISHED' && selected.provider !== 'DEMO' && selected.url?.startsWith('https://www.facebook.com/') &&
        <a className="text-link" href={selected.url} target="_blank" rel="noreferrer">Xem bài trên Facebook <ArrowUpRight size={15} /></a>}
      {selected.status === 'PUBLISHED' && selected.provider === 'DEMO' && <p className="muted">Đã xác nhận trong kênh mô phỏng · {selected.external_post_id}</p>}
      {selected.status === 'DELIVERY_UNKNOWN' && <div className="stack tight">
        <p className="muted">Kiểm tra bài trên Trang trước khi tạo lịch đăng khác. Hệ thống giữ trạng thái bất định khi chưa có xác nhận.</p>
        {selected.reviewed_at ? <Badge color="gray">Đã ghi nhận kiểm tra · {vnDate(selected.reviewed_at, true)}</Badge> : manager(user) && selected.review_action &&
          <button className="button" onClick={async () => {
            try { await api('/deliveries/' + selected.review_action + '/review','POST',{ outcome: 'CHECKED_WITH_PROVIDER' }); done('Đã lưu kết quả đối soát nội bộ.'); }
            catch (error) { notify((error as Error).message, true); }
          }}>Ghi nhận đã kiểm tra kênh</button>}
      </div>}
      {manager(user) && <div className="form-actions wrap">
        {['DRAFT','PENDING_APPROVAL','APPROVED','FAILED'].includes(selected.status) && <button className="button" onClick={() => { setDraft(selected.content); setModal('edit'); }}>Chỉnh sửa</button>}
        {selected.status === 'DRAFT' && <button className="button primary" disabled={busy} onClick={() => void postAction('submit')}>Gửi duyệt</button>}
        {selected.status === 'PENDING_APPROVAL' && <button className="button primary" disabled={busy} onClick={() => void postAction('approve')}>Duyệt nội dung</button>}
        {selected.status === 'APPROVED' && <button className="button primary" onClick={() => { setPublishSoon(false); setModal('schedule'); }}><CalendarClock size={16} /> Lên lịch đăng</button>}
        {['SCHEDULED','DRAFT','PENDING_APPROVAL','APPROVED','FAILED'].includes(selected.status) &&
          <button className="button danger" disabled={busy} onClick={() => void postAction('cancel')}>Hủy bài</button>}
      </div>}
    </div></Modal>}
    {modal === 'create' && <Modal title="Tạo nội dung tuyển dụng" close={() => setModal('')} wide><Form label="Lưu bản nháp" cancel={() => setModal('')} onSave={async (data) => {
      const image = data.get('asset');
      let asset: string | undefined;
      if (image instanceof File && image.size) {
        if (image.size > 2_000_000) throw new Error('Ảnh tối đa 2 MB.');
        asset = (await api('/assets','POST',{ mime: image.type, data: await base64(image) })).id;
      }
      const response = await api('/posts','POST',{ job_id: job, connection_id: data.get('channel'), content: draft, asset_id: asset, job_version: version });
      setPostId(response.id); done('Đã lưu bản nháp.');
    }}>
      <Field label="Đơn tuyển"><select value={job} onChange={(event) => { setJob(event.target.value); setVersion(undefined); setVariants([]); }} required><option value="">Chọn đơn tuyển</option>
        {jobs.data?.filter((item) => item.status === 'ACTIVE').map((item) => <option key={item.id} value={item.id}>{item.code} · {item.facts.title}</option>)}</select></Field>
      <Field label="Trang đăng"><select name="channel" required><option value="">Chọn trang</option>{links.data?.map((item) => <option value={item.id} key={item.id}>{item.name} {item.provider === 'DEMO' ? '· DEMO' : ''}</option>)}</select></Field>
      <Field label="Phong cách"><select value={style} onChange={(event) => setStyle(event.target.value)}><option value="friendly">Thân thiện</option><option value="formal">Trang trọng</option></select></Field>
      <Field label="Kêu gọi hành động"><select value={cta} onChange={(event) => setCta(event.target.value)}><option value="message">Nhắn tin cho Trang</option><option value="comment">Hỏi qua bình luận</option></select></Field>
      <div className="wide inline wrap"><button type="button" className="button" disabled={!job || busy} onClick={async () => {
        setBusy(true); try {
          const result = await api('/posts/variants','POST',{ job_id: job, style, cta });
          setVariants(result.variants); setVersion(result.version); setDraft(result.variants[0]);
        } catch (error) { notify((error as Error).message, true); } finally { setBusy(false); }
      }}><Sparkles size={16} /> Tạo gợi ý</button>
        {variants.map((variant, i) => <button type="button" className="button small" key={i} onClick={() => setDraft(variant)}>Bản {i + 1}</button>)}</div>
      <Field label="Nội dung" wide><textarea value={draft} onChange={(event) => setDraft(event.target.value)} required rows={7} maxLength={3500} /></Field>
      <Field label="Ảnh (tối đa 2 MB)" wide><input type="file" name="asset" accept="image/png,image/jpeg,image/webp" /></Field>
    </Form></Modal>}
    {modal === 'edit' && selected && <Modal title="Chỉnh sửa nội dung" close={() => setModal('')}><Form label="Lưu nội dung" onSave={async () => {
      await api('/posts/' + postId,'PATCH',{ action: 'edit', content: draft }); done('Đã lưu nội dung.');
    }}><Field label="Nội dung bài" wide><textarea required maxLength={3500} rows={8} value={draft} onChange={(event) => setDraft(event.target.value)} /></Field></Form></Modal>}
    {modal === 'schedule' && selected && <Modal title="Lên lịch đăng" close={() => setModal('')}><Form label="Xác nhận lịch đăng" onSave={async (data) => {
      await api('/posts/' + postId,'PATCH',{ action: 'schedule', scheduled_at: publishSoon ? new Date().toISOString() : vnISO(String(data.get('time'))), fault: data.get('fault') || undefined });
      done('Đã lưu lịch đăng, chờ xác nhận từ kênh.');
    }}>
      <label className="check wide"><input type="checkbox" checked={publishSoon} onChange={(event) => setPublishSoon(event.target.checked)} /> Đăng sớm nhất</label>
      <Field label="Thời điểm · giờ Việt Nam" wide><input type="datetime-local" name="time" defaultValue={vnInput(new Date(Date.now() + 15 * 60_000))} disabled={publishSoon} required={!publishSoon} /></Field>
      {selected.provider === 'DEMO' && <Field label="Giả lập lỗi" wide><select name="fault"><option value="">Không</option><option value="SEND_TIMEOUT">Không rõ kết quả</option><option value="TOKEN_EXPIRED">Token hết hạn</option><option value="RATE_LIMIT">Giới hạn tần suất</option></select></Field>}
    </Form></Modal>}
  </div>;
}

const capabilities: [string,string][] = [
  ['can_publish','Đăng bài'],['can_receive_messages','Nhận tin nhắn'],['can_reply_messages','Trả lời tin nhắn'],['can_receive_comments','Nhận bình luận'],
  ['can_reply_comments','Trả lời bình luận'],['can_private_reply','Nhắn riêng từ bình luận'],['can_send_followup','Gửi nhắc lịch'],
];
export function Connections({ user, refresh, notify, config }: Props & {config: AppConfig}) {
  const [load, setLoad] = useState(0);
  const [edit, setEdit] = useState<Row | null>(null);
  const [oauth, setOauth] = useState(new URLSearchParams(location.search).get('oauth') ?? '');
  const links = useData<Row[]>('/connections', refresh + load);
  const pages = useData<Row[]>(oauth ? '/facebook/pages/' + oauth : null, refresh);
  async function connect() {
    try { const response = await api('/facebook/oauth/start','POST'); location.assign(response.url); }
    catch (error) { notify((error as Error).message, true); }
  }
  const reload = (message: string) => { setLoad((value) => value + 1); setEdit(null); notify(message); };
  return <div className="stack"><Header title="Kết nối kênh" description="Kiểm tra quyền riêng của từng kênh và phạm vi tự động hóa."
    actions={manager(user) && config.facebook && <button className="button primary" onClick={() => void connect()}><Link2 size={17} /> Kết nối Facebook Page</button>} />
    {!links.data ? <DataState {...links} /> : <div className="connection-grid">
      {links.data.map((link) => <section className="card connection-card" key={link.id}>
        <div className="connection-heading"><span className="social-icon large">f</span><div><h2>{link.name}</h2><p>Facebook Page {link.provider === 'DEMO' && '· DEMO'}</p></div><Badge state={link.status} /></div>
        {link.last_error && <p className="form-error">{reasons[link.last_error] ?? link.last_error}</p>}
        <div className="capabilities">{capabilities.map(([key, label]) => <div key={key}><strong>{label}</strong><small>{reasons[link.capabilities?.[key]?.reason] ?? link.capabilities?.[key]?.reason ?? 'Chưa thiết lập'}</small>
          <span className={link.capabilities?.[key]?.enabled ? 'yes' : 'muted'}>{link.capabilities?.[key]?.enabled ? 'Có quyền' : 'Đã chặn'}</span></div>)}</div>
        <div className="inline wrap"><Badge state={link.mode} />{link.stopped && <Badge color="rose">Đã dừng Trang</Badge>}
          {manager(user) && <button className="button small" onClick={() => setEdit(link)}>Thiết lập kênh</button>}
          {manager(user) && link.provider === 'FACEBOOK' && <button className="button small" onClick={() => void connect()}>Kết nối lại</button>}
          {manager(user) && link.provider === 'DEMO' && link.last_error && <button className="button small" onClick={async () => {
            try { await api('/connections/' + link.id,'PATCH',{ reset_demo: true }); reload('Đã khôi phục kết nối DEMO.'); }
            catch (error) { notify((error as Error).message, true); }
          }}>Khôi phục DEMO</button>}</div>
      </section>)}
      {!config.facebook && <section className="card connection-card"><div className="connection-heading"><span className="social-icon large">f</span><div><h2>Facebook Page thật</h2><p>OAuth và webhook HTTPS</p></div><Badge state="NOT_CONFIGURED" /></div>
        <p className="muted">Cần cấu hình Meta App, cấp quyền cho Trang và xác nhận kết quả xét duyệt để kết nối.</p></section>}
    </div>}
    <section className="card"><CardHeader title="Các kênh khác" /><div className="simple-list inset">{[['Facebook Group và tài khoản cá nhân','MANUAL_ONLY'],['Zalo OA','NOT_CONFIGURED'],['TikTok','NOT_CONFIGURED'],['Website / biểu mẫu','NOT_CONFIGURED']].map(([label, status]) => <div key={label}><strong>{label}</strong><Badge state={status} /></div>)}</div></section>
    {edit && <Modal title={'Thiết lập · ' + edit.name} close={() => setEdit(null)}><Form label="Lưu thiết lập" onSave={async (data) => {
      await api('/connections/' + edit.id,'PATCH',{ mode: data.get('mode'), stopped: data.has('stopped'), publish_enabled: data.has('publish') }); reload('Đã lưu thiết lập kênh.');
    }}><Field label="Chế độ phản hồi" wide><select name="mode" defaultValue={edit.mode}>{['MANUAL','ASSISTED','AUTO'].map((key) => <option value={key} key={key}>{names[key]}</option>)}</select></Field>
      <label className="check wide"><input type="checkbox" name="stopped" defaultChecked={edit.stopped} /> Dừng gửi và đăng từ Trang</label>
      <label className="check wide"><input type="checkbox" name="publish" defaultChecked={edit.publish_enabled} /> Cho phép tự đăng bài đã duyệt</label>
      {edit.provider === 'FACEBOOK' && <button type="button" className="button danger wide" onClick={async () => {
        if (!window.confirm('Ngắt kết nối cục bộ và xóa token khỏi hệ thống?')) return;
        try { await api('/facebook/' + edit.id,'DELETE'); reload('Đã ngắt kết nối cục bộ.'); }
        catch (error) { notify((error as Error).message, true); }
      }}>Ngắt kết nối</button>}
    </Form></Modal>}
    {oauth && <Modal title="Chọn Facebook Page" close={() => setOauth('')}>
      {!pages.data ? <DataState {...pages} /> : <Form label="Lưu kết nối" onSave={async (data) => {
        const result = await api('/facebook/connect','POST',{ flow: oauth, page: data.get('page'), reviewed: data.has('review') });
        history.replaceState(null, '', '/connections'); setOauth(''); reload(names[result.status] ?? result.status);
      }}><Field label="Trang" wide><select name="page" required><option value="">Chọn Trang</option>{pages.data.map((page) => <option value={page.id} key={page.id}>{page.name}</option>)}</select></Field>
        <label className="check wide"><input type="checkbox" name="review" /> Tôi đã kiểm tra quyền thực tế và kết quả xét duyệt trên Meta.</label></Form>}
    </Modal>}
  </div>;
}

export function Team({ user, refresh, notify }: Props) {
  const [load, setLoad] = useState(0);
  const [form, setForm] = useState<Row | null>(null);
  const team = useData<Row[]>('/team', refresh + load);
  return <div className="stack"><Header title="Nhân viên" description="Quản lý thành viên, quyền truy cập, khu vực và ca trực."
    actions={user.role === 'OWNER' && <button className="button primary" onClick={() => setForm({})}><Plus size={18} /> Thêm thành viên</button>} />
    <section className="card table-card">{!team.data ? <DataState {...team} /> : <div className="table-scroll"><table><thead><tr><th>Thành viên</th><th>Vai trò</th><th>Khu vực</th><th>Ca trực</th><th></th></tr></thead>
      <tbody>{team.data.map((person, i) => <tr key={person.id}><td><div className="table-primary"><Avatar name={person.name} seed={i} /><span><strong>{person.name}</strong><small>{person.email}</small></span></div></td>
        <td><Badge state={person.role}>{roleNames[person.role]}</Badge></td><td>{person.area ?? '—'}</td><td>{person.role === 'RECRUITER' ? <Badge color={person.on_duty ? 'mint' : 'gray'}>{person.on_duty ? 'Đang trực' : 'Ngoài ca'}</Badge> : '—'}</td>
        <td>{manager(user) && person.role === 'RECRUITER' && <button className="button small" onClick={() => setForm(person)}>Chỉnh sửa</button>}</td></tr>)}</tbody></table></div>}</section>
    {form && <Modal title={form.id ? 'Thiết lập nhân viên' : 'Thêm thành viên'} close={() => setForm(null)}><Form label={form.id ? 'Lưu thiết lập' : 'Thêm thành viên'} onSave={async (data) => {
      await api(form.id ? '/team/' + form.id : '/team', form.id ? 'PATCH' : 'POST', form.id ? { area: data.get('area') || null, on_duty: data.has('duty') }
        : { name: data.get('name'), email: data.get('email'), password: data.get('password'), role: data.get('role'), area: data.get('area') || undefined });
      setForm(null); setLoad((value) => value + 1); notify('Đã lưu thành viên.');
    }}>
      {!form.id && <><Field label="Họ và tên" wide><input name="name" required /></Field><Field label="Email"><input name="email" type="email" required /></Field>
        <Field label="Mật khẩu tạm thời"><input name="password" type="password" minLength={12} required /></Field><Field label="Vai trò"><select name="role" defaultValue="RECRUITER">{['MANAGER','RECRUITER','VIEWER'].map((key) => <option value={key} key={key}>{roleNames[key]}</option>)}</select></Field></>}
      <Field label="Khu vực"><input name="area" defaultValue={form.area ?? ''} /></Field>{form.id && <label className="check wide"><input type="checkbox" name="duty" defaultChecked={form.on_duty} /> Đang trực</label>}
    </Form></Modal>}
  </div>;
}

export function Settings({ refresh, notify }: Props) {
  const [load, setLoad] = useState(0);
  const settings = useData<Row>('/settings', refresh + load);
  const current = settings.data;
  return <div className="stack"><Header title="Thiết lập AI" description="Quản lý quyền tự động, giờ yên tĩnh, ngân sách và lưu giữ dữ liệu."
    actions={current?.automation && <button className="button danger" onClick={async () => {
      try { await api('/settings','PATCH',{ ...current, automation: false }); setLoad((value) => value + 1); notify('Đã dừng tự động cho tổ chức.'); }
      catch (error) { notify((error as Error).message, true); }
    }}>Dừng tự động</button>} />
    {!current ? <DataState {...settings} /> : <section className="card settings-card">
      <CardHeader title="Chính sách tổ chức" description="Tắt tự động sẽ chặn các tác vụ đang chờ. Yêu cầu đã chuyển đến kênh có thể vẫn hoàn tất." action={<Badge color={current.automation ? 'mint' : 'rose'}>{current.automation ? 'Tự động đang bật' : 'Tự động đã dừng'}</Badge>} />
      <Form key={load} label="Lưu chính sách" onSave={async (data) => {
        await api('/settings','PATCH',{ automation: data.has('automation'), reply_at_night: data.has('night'), retention_days: Number(data.get('retention')),
          quiet_start: Number(data.get('from')), quiet_end: Number(data.get('to')), ai_daily_budget: Number(data.get('budget')) });
        setLoad((value) => value + 1); notify('Đã lưu chính sách tổ chức.');
      }}><label className="check wide"><input type="checkbox" name="automation" defaultChecked={current.automation} /> Cho phép tự động trong phạm vi từng Trang</label>
        <label className="check wide"><input type="checkbox" name="night" defaultChecked={current.reply_at_night} /> Cho phép AI trả lời tin chủ động ngoài khung giờ làm việc</label>
        <Field label="Bắt đầu giờ nghỉ (0–23)"><input type="number" name="from" min="0" max="23" required defaultValue={current.quiet_start} /></Field>
        <Field label="Kết thúc giờ nghỉ (0–23)"><input type="number" name="to" min="0" max="23" required defaultValue={current.quiet_end} /></Field>
        <Field label="Số ngày lưu hồ sơ"><input type="number" name="retention" min="30" max="730" required defaultValue={current.retention_days} /></Field>
        <Field label="Ngân sách OpenAI (lượt gọi/ngày)" hint="0 sẽ dùng luật cục bộ."><input type="number" name="budget" min="0" max="10000" required defaultValue={current.ai_daily_budget} /></Field>
      </Form>
    </section>}
  </div>;
}
export function Reports({ refresh }: Props) {
  const [days, setDays] = useState('7');
  const report = useData<Row>('/reports?days=' + days, refresh);
  const value = report.data;
  const definitions: [string,string][] = [['unique_people','Người quan tâm duy nhất'],['applications','Nhu cầu / ứng tuyển'],['consent','Người đồng ý liên hệ'],['contacted','Đã liên hệ'],
    ['appointments','Có lịch hẹn'],['interviewed','Đã phỏng vấn'],['hired','Đã nhận việc'],['started','Đã bắt đầu làm']];
  return <div className="stack"><Header title="Báo cáo tuyển dụng" description="Theo dõi kết quả theo nhóm nhu cầu được mở trong kỳ."
    actions={<Select value={days} setValue={setDays} label="Khoảng báo cáo" options={ [['7','7 ngày qua'],['14','14 ngày qua'],['30','30 ngày qua'],['90','90 ngày qua']] } />} />
    {!value ? <DataState {...report} /> : <>
      <section className="card report-chart"><CardHeader title="Nhu cầu và ứng viên theo ngày" description={vnDate(value.from, true) + ' đến ' + vnDate(value.until, true) + ' · giờ Việt Nam'} /><Chart series={value.series} /></section>
      <div className="dashboard-grid"><section className="card"><CardHeader title="Kết quả theo nhóm nhu cầu" description="Tỷ lệ hồ sơ dùng tổng nhu cầu làm mẫu số. Tỷ lệ đồng ý dùng số người quan tâm." />
        <div className="simple-list inset">{definitions.map(([key, label]) => {
          const count = value.counts[key];
          const denominator = key === 'consent' ? value.counts.unique_people : value.counts.applications;
          return <div key={key}><strong>{label}</strong><span>{number(count)}{!['unique_people','applications'].includes(key) && denominator > 0 ? ' · ' + Math.round(count / denominator * 100) + '%' : ''}</span></div>;
        })}</div></section>
        <div className="stack"><section className="card"><CardHeader title="Vận hành" />
          <div className="simple-list inset">{[['Phản hồi đầu tiên',value.response_seconds == null ? '—' : number(value.response_seconds) + ' giây'],['Hội thoại đang chờ',value.inbox.waiting],
            ...(value.ops ? [['Bị chặn gửi',value.ops.blocked],['Cần đối soát',value.ops.unknown],['Lỗi kết nối',value.ops.connection_errors],['Lượt gọi OpenAI',value.ops.ai_calls],['Token OpenAI',value.ops.tokens],['Chi phí OpenAI ước tính',Number(value.ops.ai_estimated_usd ?? 0).toFixed(4) + ' USD']] : [])].map(([label, value]) =>
            <div key={label}><strong>{label}</strong><span>{value}</span></div>)}</div></section>
          <section className="card"><CardHeader title="Nguồn" /><div className="simple-list inset">{value.source.length ? value.source.map((entry: Row) => <div key={entry.source}><strong>{entry.source}</strong><span>{entry.count}</span></div>) : <p className="muted">Chưa có dữ liệu trong kỳ.</p>}</div></section></div>
      </div>
    </>}
  </div>;
}
export function Audit({ refresh }: Props) {
  const entries = useData<Row[]>('/audit', refresh);
  const descriptions: Row = { SESSION_LOGIN: 'Đăng nhập', JOB_VERSION_SAVED: 'Lưu phiên bản đơn tuyển', JOB_APPROVE: 'Duyệt đơn tuyển',
    INBOUND_RECEIVED: 'Tiếp nhận sự kiện', SEND_SENT: 'Kênh xác nhận gửi', AI_PROPOSAL_VALIDATED: 'Xác thực đề xuất AI', CONTACT_OPT_OUT: 'Ngừng liên hệ',
    CANDIDATE_REDACTED: 'Xóa dữ liệu cá nhân', DEMO_SEEDED: 'Tạo dữ liệu mô phỏng', APPLICATION_ASSIGNED: 'Phân công hồ sơ',
    AI_FALLBACK: 'Chuyển xử lý khi AI lỗi', SETTINGS_UPDATED: 'Cập nhật chính sách', CONVERSATION_TAKEOVER: 'Tiếp quản hội thoại' };
  return <div className="stack"><Header title="Nhật ký hoạt động" description="Theo dõi thay đổi quyền, đơn tuyển, gửi tin và xử lý dữ liệu." />
    <section className="card table-card">{!entries.data ? <DataState {...entries} /> : entries.data.length ? <div className="table-scroll"><table><thead><tr><th>Thời điểm</th><th>Hành động</th><th>Tác nhân</th><th>Chi tiết</th></tr></thead>
      <tbody>{entries.data.map((row) => <tr key={row.seq}><td>{vnDate(row.created_at, true)}</td><td><strong>{descriptions[row.action] ?? row.action}</strong></td>
        <td>{row.actor}</td><td>{Object.keys(row.detail).length ? <details><summary>Xem chi tiết</summary><pre>{JSON.stringify(row.detail,null,2)}</pre></details> : '—'}</td></tr>)}</tbody></table></div> : <Empty title="Chưa có nhật ký" />}</section></div>;
}
export function Onboarding({ user, config }: {user: Session; config: AppConfig}) {
  const steps = [
    { icon: ClipboardList, title: 'Xác minh đơn tuyển', subtitle: 'Tạo bản nháp, nhập nguồn và duyệt phiên bản.', href: '/jobs', action: 'Mở đơn tuyển' },
    { icon: Radio, title: 'Kiểm tra kênh tiếp nhận', subtitle: config.demo ? 'Trang DEMO đã có sẵn để tạo sự kiện mô phỏng.' : 'Kết nối Facebook Page và xác nhận quyền theo từng tính năng.', href: '/connections', action: 'Mở kết nối' },
    { icon: UsersRound, title: 'Thử quy trình tiếp quản', subtitle: 'Mở hội thoại, phân công nhân viên và lưu lịch hẹn.', href: '/inbox', action: 'Mở hộp thư' },
  ];
  return <div className="stack"><Header title="Bắt đầu" description={user.org_name} />
    <section className="card welcome-card"><span className="tile-icon tile-violet"><Rocket size={22} /></span><h2>Thiết lập quy trình tuyển dụng</h2><p className="muted">Ý kiến và dữ kiện đã xác minh của đội tuyển dụng là nguồn thông tin để AI tư vấn.</p></section>
    <div className="connection-grid">{steps.filter((step) => step.href !== '/inbox' || user.role !== 'VIEWER').map(({ icon: Icon, title, subtitle, href, action }) => <section className="card connection-card" key={title}>
      <span className="tile-icon tile-violet"><Icon size={20} /></span><h2>{title}</h2><p className="muted">{subtitle}</p><a className="text-link" href={href}>{action}<ArrowRight size={16} /></a>
    </section>)}</div>
  </div>;
}
