import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Bot, CirclePause, CircleUserRound, Filter, FlaskConical, Hand, Search, Send, UserRound } from 'lucide-react';
import { JobSummary } from './jobs';
import { api, Avatar, Badge, DataState, Empty, Field, Form, Header, manager, Modal, names, reasons, Select, useData, vnClock, vnDate, type AppConfig, type Notify, type Row, type Session } from './ui';

const query = () => new URLSearchParams(location.search);
export function Inbox({ user, refresh, notify, config }: {user: Session; refresh: number; notify: Notify; config: AppConfig}) {
  const [selected, setSelected] = useState(query().get('id') ?? '');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [unread, setUnread] = useState(query().get('unread') ?? '');
  const [status, setStatus] = useState(query().get('status') ?? '');
  const [jobFilter, setJobFilter] = useState('');
  const [personFilter, setPersonFilter] = useState('');
  const [filters, setFilters] = useState(Boolean(query().get('status')));
  const [load, setLoad] = useState(0);
  const [sim, setSim] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [compose, setCompose] = useState('');
  const [busy, setBusy] = useState(false);
  const [profileAction, setProfileAction] = useState('');
  const jobs = useData<Row[]>('/jobs', refresh);
  const people = useData<Row[]>('/team', refresh);
  const connectors = useData<Row[]>(sim ? '/connections' : null, refresh);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ q: search, kind, unread, status, job: jobFilter, assignee: personFilter })) if (value) params.set(key, value);
  const list = useData<Row[]>('/inbox?' + params, refresh + load);
  const current = useData<Row>(selected ? '/conversations/' + selected : null, refresh + load);
  const scroll = useRef<HTMLDivElement>(null);
  const thread = current.data;
  const messages = thread?.messages as Row[] | undefined;
  const updated = () => setLoad((value) => value + 1);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [selected, messages?.length]);
  function choose(key: string) {
    setSelected(key); setCompose(''); setShowProfile(false);
    history.replaceState(null, '', key ? '/inbox?id=' + key : '/inbox');
  }
  async function act(action: string) {
    setBusy(true);
    try { await api('/conversations/' + selected + '/action','POST',{ action }); updated(); notify('Đã cập nhật hội thoại.'); }
    catch (error) { notify((error as Error).message, true); }
    finally { setBusy(false); }
  }
  async function send() {
    if (!compose.trim() || !thread) return;
    setBusy(true);
    try {
      await api('/conversations/' + selected + '/send','POST',{ text: compose, revision: thread.revision }); setCompose(''); updated(); notify('Tin được đưa vào hàng đợi.');
    } catch (error) { notify((error as Error).message, true); }
    finally { setBusy(false); }
  }
  const canSend = thread?.owner_id === user.id && thread?.status === 'HUMAN_ACTIVE' && !thread?.profile?.opted_out_at;
  const activeThread = list.data?.find((entry) => entry.id === selected);
  return <div className="stack inbox-page">
    <Header title="Hộp thư" description="Quản lý tin nhắn, bình luận và chuyển hội thoại cho nhân viên." actions={config.demo && manager(user) &&
      <button className="button primary" onClick={() => setSim(true)}><FlaskConical size={17} /> Mô phỏng sự kiện</button>} />
    <section className={'card inbox-shell' + (selected ? ' selected' : '') + (showProfile ? ' profile-open' : '')}>
      <aside className="thread-pane">
        <div className="thread-tools"><label className="search"><Search size={16} /><input placeholder="Tìm hội thoại…" aria-label="Tìm hội thoại" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <button className={'icon-button' + (filters ? ' tinted' : '')} aria-label="Bộ lọc hộp thư" onClick={() => setFilters(!filters)}><Filter size={17} /></button></div>
        <div className="thread-tabs"><button className={!kind && !unread ? 'selected-tab' : ''} onClick={() => { setKind(''); setUnread(''); }}>Tất cả</button>
          <button className={unread ? 'selected-tab' : ''} onClick={() => { setKind(''); setUnread('true'); }}>Chưa trả lời</button>
          <button className={kind === 'COMMENT' ? 'selected-tab' : ''} onClick={() => { setKind('COMMENT'); setUnread(''); }}>Bình luận</button></div>
        {filters && <div className="thread-filters">
          <Select value={kind} setValue={setKind} label="Loại kênh" options={ [['','Tất cả loại'],['MESSAGE','Tin nhắn'],['COMMENT','Bình luận']] } />
          <Select value={status} setValue={setStatus} label="Trạng thái hội thoại" options={ [['','Tất cả trạng thái'],...['BOT_ACTIVE','HANDOFF_PENDING','HUMAN_ACTIVE','PAUSED','CLOSED'].map((key): [string,string] => [key,names[key]])] } />
          <Select value={jobFilter} setValue={setJobFilter} label="Đơn tuyển" options={ [['','Mọi đơn tuyển'],...(jobs.data ?? []).map((item): [string,string] => [item.id,item.facts.title])] } />
          <Select value={personFilter} setValue={setPersonFilter} label="Nhân viên" options={ [['','Mọi nhân viên'],...(people.data ?? []).filter((item) => item.role !== 'VIEWER').map((item): [string,string] => [item.id,item.name])] } />
        </div>}
        <div className="threads" aria-label="Danh sách hội thoại">
          {!list.data ? <DataState {...list} /> : !list.data.length ? <Empty title="Chưa có hội thoại phù hợp" /> : list.data.map((entry, index) =>
            <button key={entry.id} className={'thread-item' + (selected === entry.id ? ' current' : '')} onClick={() => choose(entry.id)}>
              <Avatar name={entry.name} seed={index} /><span className="thread-copy"><span><strong>{entry.name}</strong><time>{vnClock(entry.updated_at)}</time></span>
                <small>{entry.snippet}</small><span className="thread-meta">{entry.kind === 'COMMENT' ? 'Bình luận' : 'Messenger'}{entry.job_title ? ' · ' + entry.job_title : ''}</span></span>{entry.unread && <i className="unread-dot" />}
            </button>)}
        </div>
      </aside>
      <div className="chat-pane">
        {!selected ? <Empty title="Chọn một hội thoại" description="Tin nhắn và bản nháp sẽ hiển thị tại đây." /> : !thread ? <DataState {...current} /> : <>
          <div className="chat-top"><button className="icon-button mobile-back" aria-label="Về danh sách" onClick={() => choose('')}><ArrowLeft size={19} /></button>
            <Avatar name={thread.profile.name} /><div><strong>{thread.profile.name}</strong><small>{thread.connection?.name} · {names[thread.kind]}</small></div>
            <div className="chat-top-actions"><Badge state={thread.status} /><button className="icon-button profile-toggle" aria-label="Hồ sơ ứng viên" onClick={() => setShowProfile(!showProfile)}><CircleUserRound size={19} /></button></div></div>
          <div className="chat-bar">
            {thread.status !== 'HUMAN_ACTIVE' && <button className="button small primary" onClick={() => void act('takeover')} disabled={busy}><Hand size={15} /> Tiếp quản</button>}
            {thread.status !== 'BOT_ACTIVE' && !thread.profile.opted_out_at && <button className="button small" onClick={() => void act('resume')} disabled={busy}><Bot size={15} /> Trả lại cho AI</button>}
            {thread.status !== 'PAUSED' && <button className="button small" onClick={() => void act('pause')} disabled={busy}><CirclePause size={15} /> Tạm dừng</button>}
            {canSend && thread.kind === 'MESSAGE' && <button className="button small flat" onClick={async () => {
              try { const notice = await api('/followup-notice'); setCompose(notice.text); }
              catch (error) { notify((error as Error).message, true); }
            }}>Xin phép nhắc lịch</button>}
            {thread.unread && <button className="button small flat" onClick={() => void act('read')}>Đánh dấu đã đọc</button>}
          </div>
          <div className="chat-log" ref={scroll}>
            {(messages ?? []).map((message, index) => {
              const outgoing = message.direction === 'OUTBOUND';
              const day = vnDate(message.event_at);
              return <div className="chat-line" key={message.id}>{(index === 0 || day !== vnDate(messages![index - 1].event_at)) && <div className="chat-date">{day}</div>}
                <div className={'bubble-row' + (outgoing ? ' outgoing' : '')}>
                  {outgoing ? <span className="tile-icon small tile-violet">{message.actor === 'HUMAN' ? <UserRound size={16} /> : <Bot size={16} />}</span> : <Avatar name={thread.profile.name} size="mini" />}
                  <div><div className="bubble">{message.body}</div><div className="bubble-meta">{outgoing && (message.actor === 'HUMAN' ? 'Nhân viên' : message.actor === 'FOLLOWUP' ? 'Nhắc lịch' : 'AI') + ' · '}
                    {vnClock(message.event_at)}{message.demo && outgoing && ' · DEMO'}{message.facts.length > 0 && <span title={message.facts.join('\n')}> · {message.facts.length} dữ kiện</span>}</div></div>
                </div></div>;
            })}
            {(thread.actions as Row[]).filter((action) => action.status === 'DRAFT').map((action) => <div className="draft-box" key={action.id}><Badge color="violet">Bản nháp AI</Badge>
              <p>{action.draft}</p><button className="button small primary" onClick={async () => {
                try { await api('/conversations/' + selected + '/approve-draft','POST',{ action_id: action.id }); updated(); notify('Bản nháp đã được đưa vào hàng đợi.'); }
                catch (error) { notify((error as Error).message, true); }
              }}>Duyệt và xếp hàng</button></div>)}
          </div>
          {thread.actions?.[0] && ['FAILED','BLOCKED','DELIVERY_UNKNOWN','PENDING','SENDING'].includes(thread.actions[0].status) &&
            <div className="send-state"><Badge state={thread.actions[0].status} /> <span>{reasons[thread.actions[0].reason] ?? thread.actions[0].reason ?? ''}</span></div>}
          <form className="composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
            <textarea aria-label="Nội dung trả lời" rows={1} value={compose} onChange={(event) => setCompose(event.target.value)} disabled={!canSend} maxLength={1600}
              placeholder={thread.profile.opted_out_at ? 'Ứng viên đã yêu cầu ngừng liên hệ' : canSend ? 'Nhập nội dung trả lời…' : 'Tiếp quản để gửi trả lời'} />
            <button className="button primary icon-only" aria-label="Gửi trả lời" disabled={!canSend || !compose.trim() || busy}><Send size={18} /></button>
          </form>
        </>}
      </div>
      <aside className="profile-pane">
        <div className="profile-title"><h3>Hồ sơ ứng viên</h3><button className="icon-button profile-toggle" aria-label="Quay lại hội thoại" onClick={() => setShowProfile(false)}><ArrowRight size={17} /></button></div>
        {thread ? <div className="profile-content">
          <div className="profile-person"><Avatar name={thread.profile.name} size="large" /><strong>{thread.profile.name}</strong><small>{thread.kind === 'COMMENT' ? 'Từ bình luận Facebook' : 'Từ Messenger'}</small></div>
          <div className="profile-facts"><div><small>Điện thoại</small><strong>{thread.profile.phone ?? 'Chưa cung cấp'}</strong></div>
            <div><small>Khu vực mong muốn</small><strong>{thread.profile.area ?? 'Chưa cung cấp'}</strong></div><div><small>Phụ trách</small><strong>{activeThread?.assignee_name ?? (people.data ?? []).find((p) => p.id === thread.assignee_id)?.name ?? 'Chưa phân công'}</strong></div></div>
          <h4>Đơn tuyển quan tâm</h4>{thread.job ? <JobSummary job={thread.job} /> : <p className="muted">{thread.job_id ? 'Đơn chưa có hiệu lực' : 'Chưa xác định đơn'}</p>}
          <div className="stack tight"><a href={'/candidates?id=' + thread.application_id} className="button">Mở hồ sơ <ArrowRight size={15} /></a>
            {manager(user) && <button className="button" onClick={() => setProfileAction('assign')}>Giao nhân viên</button>}
            <a className="button" href={'/calendar?application=' + thread.application_id}>Đặt lịch</a></div>
          {config.demo && thread.connection?.provider === 'DEMO' && manager(user) && <button className="button small flat demo-next" onClick={() => setSim(true)}><FlaskConical size={15} /> Mô phỏng lượt tiếp theo</button>}
        </div> : <p className="muted profile-empty">Chọn hội thoại để xem hồ sơ.</p>}
      </aside>
    </section>
    {profileAction === 'assign' && thread && <Modal title="Giao nhân viên" close={() => setProfileAction('')}><Form label="Lưu phân công" onSave={async (data) => {
      const person = String(data.get('person'));
      await api('/applications/' + thread.application_id,'PATCH',person === 'AUTO' ? { auto_assign: true } : { assignee_id: person || null });
      setProfileAction(''); updated(); notify('Đã cập nhật phân công.');
    }}><Field wide label="Người phụ trách"><select name="person" defaultValue={thread.assignee_id ?? 'AUTO'}>
      <option value="AUTO">Tự phân công</option><option value="">Chưa phân công</option>{people.data?.filter((item) => item.role !== 'VIEWER').map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></Field></Form></Modal>}
    {sim && <Modal title="Mô phỏng sự kiện Facebook" close={() => setSim(false)}>
      <Form label="Tiếp nhận sự kiện DEMO" cancel={() => setSim(false)} onSave={async (form) => {
        const connection = String(form.get('connection'));
        if (!connection) throw new Error('Chưa có Trang DEMO.');
        const event = { external_id: String(form.get('external_id') || crypto.randomUUID()), external_user: String(form.get('external_user') || 'demo-' + crypto.randomUUID().slice(0, 8)),
          text: String(form.get('message') || ''), demo_name: String(form.get('name') || 'Khách mô phỏng'), kind: form.get('kind'), attachment: false,
          occurred_at: new Date(Date.now() - Number(form.get('hours')) * 3600000).toISOString(), job_id: form.get('job') || undefined, fault: form.get('fault') || undefined,
          demo_conversation: form.get('reuse') && thread ? thread.id : undefined };
        const result = await api('/demo/events','POST',{ connection_id: connection, event });
        setSim(false); if (result.conversation_id) choose(result.conversation_id);
        updated(); notify(result.duplicate ? 'Sự kiện đã được tiếp nhận trước đó.' : 'Đã lưu sự kiện mô phỏng.');
      }}>
        <Field label="Trang DEMO"><select name="connection" required>{connectors.data?.filter((entry) => entry.provider === 'DEMO').map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></Field>
        <Field label="Loại sự kiện"><select name="kind" defaultValue={thread?.kind ?? 'MESSAGE'}><option value="MESSAGE">Tin nhắn đến</option><option value="COMMENT">Bình luận</option><option value="ECHO">Echo</option><option value="DELIVERY">Đã chuyển</option><option value="READ">Đã đọc</option></select></Field>
        <Field label="Tên ứng viên"><input name="name" placeholder="Khách mô phỏng" /></Field>
        <Field label="Đơn tuyển liên quan"><select name="job"><option value="">Chưa xác định</option>{jobs.data?.map((job) => <option key={job.id} value={job.id}>{job.code} · {job.facts.title}</option>)}</select></Field>
        {thread?.connection?.provider === 'DEMO' && <label className="check wide"><input type="checkbox" name="reuse" defaultChecked /> Dùng hội thoại đang mở</label>}
        <Field label="Nội dung gửi đến" wide><textarea name="message" rows={3} defaultValue="Cho em hỏi lương cơ bản và tăng ca ạ" /></Field>
        <Field label="External event ID"><input name="external_id" placeholder="Tự tạo nếu để trống" /></Field>
        <Field label="External user ID"><input name="external_user" placeholder="Tự tạo nếu để trống" /></Field>
        <Field label="Sự kiện cách đây (giờ)"><input name="hours" type="number" min="0" max="168" defaultValue="0" /></Field>
        <Field label="Giả lập lỗi"><select name="fault"><option value="">Không</option><option value="AI_TIMEOUT">AI timeout</option><option value="SEND_TIMEOUT">Gửi timeout</option><option value="RATE_LIMIT">Giới hạn gửi</option><option value="TOKEN_EXPIRED">Token hết hạn</option></select></Field>
      </Form>
    </Modal>}
  </div>;
}
