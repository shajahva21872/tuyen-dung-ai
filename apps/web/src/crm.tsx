import { useState } from 'react';
import { ArrowUpRight, CalendarDays, Check, Clock3, Download, LayoutGrid, List, Plus, Search } from 'lucide-react';
import { api, Avatar, Badge, CardHeader, DataState, Empty, Field, Form, Header, manager, Modal, names, Pager, Select, stageNames, useData, vnDate, vnInput, vnISO, type Notify, type Row, type Session } from './ui';

type Props = { user: Session; refresh: number; notify: Notify };
const stageOptions = Object.entries(stageNames);
export function Candidates({ user, refresh, notify }: Props) {
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('');
  const [mode, setMode] = useState('list');
  const [selected, setSelected] = useState(new URLSearchParams(location.search).get('id') ?? '');
  const [load, setLoad] = useState(0);
  const [edit, setEdit] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const list = useData<Row[]>('/applications', refresh + load);
  const details = useData<Row>(selected ? '/applications/' + selected : null, refresh + load);
  const team = useData<Row[]>(selected ? '/team' : null, refresh);
  const rows = list.data?.filter((row) => (!stage || row.status === stage) && [row.name,row.job_title,row.area,row.phone].join(' ').toLowerCase().includes(search.toLowerCase()));
  const current = details.data;
  async function patch(input: Row, message: string) {
    await api('/applications/' + selected, 'PATCH', input);
    setLoad((value) => value + 1);
    notify(message);
  }
  return <div className="stack">
    <Header title="Ứng viên" description="Theo dõi từng nhu cầu, đồng ý liên hệ và kết quả tuyển dụng."
      actions={manager(user) && <a className="button" href="/api/export/applications"><Download size={17} /> Xuất CSV</a>} />
    <section className="card table-card">
      <div className="table-tools"><label className="search"><Search size={17} /><input aria-label="Tìm ứng viên" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên, số liên hệ, đơn tuyển…" /></label>
        <Select value={stage} setValue={setStage} label="Giai đoạn hồ sơ" options={ [['','Tất cả giai đoạn'],...stageOptions] } />
        <div className="view-toggle"><button className={'icon-button ' + (mode === 'list' ? 'tinted' : '')} aria-label="Dạng bảng" onClick={() => setMode('list')}><List size={18} /></button>
          <button className={'icon-button ' + (mode === 'board' ? 'tinted' : '')} aria-label="Dạng Kanban" onClick={() => setMode('board')}><LayoutGrid size={17} /></button></div></div>
      {!rows ? <DataState {...list} /> : rows.length === 0 ? <Empty title="Chưa có ứng viên phù hợp" /> : mode === 'list' ?
        <div className="table-scroll"><table><thead><tr><th>Ứng viên</th><th>Đơn quan tâm</th><th>Giai đoạn</th><th>Nhân viên phụ trách</th><th>Nguồn</th><th></th></tr></thead>
          <tbody>{rows.map((row, i) => <tr key={row.id}><td><div className="table-primary"><Avatar name={row.name} seed={i} /><span>
            <button className="bare strong left" onClick={() => setSelected(row.id)}>{row.name}</button><small>{row.phone ?? row.area ?? 'Chưa có liên hệ'}</small></span></div></td>
            <td>{row.job_title ?? 'Chưa xác định'}</td><td><Badge state={row.status} /></td><td>{row.assignee_name ?? 'Chưa phân công'}</td><td>{row.source}</td>
            <td><button className="icon-button" aria-label={'Chi tiết ' + row.name} onClick={() => setSelected(row.id)}><ArrowUpRight size={17} /></button></td></tr>)}</tbody></table></div>
        : <div className="kanban">{stageOptions.filter(([key]) => !stage || key === stage).map(([key, label]) => {
          const entries = rows.filter((row) => row.status === key);
          return <section key={key}><h3>{label} <span>{entries.length}</span></h3>{entries.map((row, i) => <button className="kanban-card" onClick={() => setSelected(row.id)} key={row.id}>
            <Avatar name={row.name} seed={i} /><span><strong>{row.name}</strong><small>{row.job_title ?? 'Chưa xác định'}</small></span></button>)}</section>;
        })}</div>}
      <Pager count={rows?.length ?? 0} suffix="nhu cầu" />
    </section>
    {selected && <Modal title={current?.profile?.name ?? 'Hồ sơ ứng viên'} close={() => { setSelected(''); setEdit(false); setPrivacy(false); }} wide>
      {!current ? <DataState {...details} /> : <div className="modal-body stack tight">
        <div className="inline wrap"><Badge state={current.status} /><span className="muted">{current.source} · {vnDate(current.created_at, true)}</span>
          {current.profile.opted_out_at && <Badge color="rose">Đã ngừng liên hệ</Badge>}</div>
        <div className="detail-grid">
          {[['Điện thoại',current.profile.phone],['Khu vực mong muốn',current.profile.area],['Ngày có thể bắt đầu',current.profile.start_day],
            ['Ca mong muốn',current.profile.desired_shift],['Chỗ ở',current.profile.housing == null ? null : current.profile.housing ? 'Cần hỗ trợ' : 'Không cần'],
            ['Phụ trách',team.data?.find((row) => row.id === current.assignee_id)?.name]].map(([key, value]) =>
            <div key={key}><small>{key}</small><strong>{value ?? 'Chưa cung cấp'}</strong></div>)}
        </div>
        {edit && <Form label="Lưu hồ sơ" cancel={() => setEdit(false)} onSave={async (data) => {
          const values: Row = {};
          for (const key of ['name','area','start_day','desired_shift','phone']) values[key] = data.get(key) || null;
          if (!current.profile.phone && !values.phone) delete values.phone;
          values.housing = data.get('housing') === '' ? null : data.get('housing') === 'true';
          await patch(values, 'Đã lưu hồ sơ.'); setEdit(false);
        }}>
          <Field label="Tên gọi"><input name="name" required maxLength={100} defaultValue={current.profile.name} /></Field>
          <Field label="Khu vực"><input name="area" defaultValue={current.profile.area ?? ''} /></Field>
          <Field label="Điện thoại"><input name="phone" type="tel" defaultValue={current.profile.phone ?? ''} /></Field>
          <Field label="Ngày bắt đầu"><input name="start_day" type="date" defaultValue={current.profile.start_day ?? ''} /></Field>
          <Field label="Ca mong muốn"><input name="desired_shift" defaultValue={current.profile.desired_shift ?? ''} /></Field>
          <Field label="Nhu cầu chỗ ở"><select name="housing" defaultValue={current.profile.housing == null ? '' : String(current.profile.housing)}><option value="">Chưa cung cấp</option><option value="true">Cần hỗ trợ</option><option value="false">Không cần</option></select></Field>
        </Form>}
        {!current.profile.redacted_at && !edit && <div className="inline wrap">
          <button className="button" onClick={() => setEdit(true)}>Sửa hồ sơ</button>
          <a className="button" href={'/calendar?application=' + selected}><CalendarDays size={16} /> Đặt lịch</a>
          {list.data?.find((entry) => entry.id === selected)?.conversation_id && <a className="button" href={'/inbox?id=' + list.data.find((entry) => entry.id === selected)!.conversation_id}>Mở hội thoại</a>}
        </div>}
        {!current.profile.redacted_at && <div className="inline wrap">
          <Select label="Cập nhật giai đoạn" value={current.status} setValue={(value) => void patch({ status: value }, 'Đã cập nhật giai đoạn.').catch((error) => notify(error.message, true))}
            options={stageOptions.filter(([key]) => manager(user) || !['HIRED','STARTED'].includes(key) || current.status === key)} />
          {manager(user) && <Select label="Giao nhân viên" value={current.assignee_id ?? ''} setValue={(value) => void patch(value === 'AUTO' ? { auto_assign: true } : { assignee_id: value || null }, 'Đã cập nhật phân công.').catch((error) => notify(error.message, true))}
            options={ [['','Chưa phân công'],['AUTO','Tự phân công'],...(team.data ?? []).filter((item) => item.role !== 'VIEWER').map((item): [string,string] => [item.id,item.name])] } />}
        </div>}
        <h3>Đồng ý liên hệ</h3>
        {current.consents.length ? <div className="simple-list">{current.consents.map((entry: Row, index: number) => <div key={index}>
          <strong>{entry.purpose === 'RECRUITING_CALL' ? 'Gọi điện tuyển dụng' : 'Nhắc lịch hẹn'}</strong>
          <span>{vnDate(entry.granted_at, true)}</span><Badge color={entry.revoked_at ? 'gray' : 'mint'}>{entry.revoked_at ? 'Đã rút' : 'Đã đồng ý'}</Badge>
        </div>)}</div> : <p className="muted">Chưa có đồng ý được ghi nhận.</p>}
        {manager(user) && current.possible_duplicates?.length > 0 && <><h3>Hồ sơ cùng số liên hệ</h3>
          <p className="muted">Kiểm tra danh tính trước khi hợp nhất. Các nhu cầu và hội thoại vẫn giữ lịch sử riêng.</p>
          <div className="simple-list">{current.possible_duplicates.map((duplicate: Row) => <div key={duplicate.id}><span>{duplicate.name}</span>
            <button className="button small" onClick={async () => {
              if (!window.confirm('Bạn đã xác minh hai hồ sơ thuộc cùng một người?')) return;
              try { await api('/applications/' + selected + '/merge','POST',{ source_candidate_id: duplicate.id, confirmed: true });
                setLoad((value) => value + 1); notify('Đã hợp nhất hồ sơ.'); }
              catch (error) { notify((error as Error).message, true); }
            }}>Hợp nhất vào hồ sơ này</button></div>)}</div></>}
        <h3>Lịch sử</h3><div className="simple-list">{current.history.slice(0, 8).map((entry: Row, index: number) => <div key={index}><span>{stageNames[entry.status]}</span><small>{vnDate(entry.changed_at, true)}</small></div>)}</div>
        {!current.profile.redacted_at && <details open={privacy} onToggle={(e) => setPrivacy(e.currentTarget.open)}><summary>Quyền riêng tư</summary><div className="form-actions wrap">
          {!current.profile.opted_out_at && <button className="button" onClick={() => void patch({ stop_contact: true }, 'Đã ngừng liên hệ.').catch((error) => notify(error.message, true))}>Ngừng liên hệ</button>}
          {manager(user) && <button className="button danger" onClick={() => {
            if (window.confirm('Xóa thông tin cá nhân và nội dung hội thoại của ứng viên này?')) void patch({ erase: true }, 'Đã xóa thông tin cá nhân.').catch((error) => notify(error.message, true));
          }}>Xóa dữ liệu cá nhân</button>}</div></details>}
      </div>}
    </Modal>}
  </div>;
}

export function Calendar({ user, refresh, notify }: Props) {
  const initial = new URLSearchParams(location.search).get('application') ?? '';
  const [modal, setModal] = useState(initial ? 'appointment' : '');
  const [selected, setSelected] = useState<Row | null>(null);
  const [appId, setAppId] = useState(initial);
  const [load, setLoad] = useState(0);
  const calendar = useData<Row>('/calendar', refresh + load);
  const applications = useData<Row[]>('/applications', refresh + load);
  const entries = calendar.data;
  const done = (message: string) => { setModal(''); setSelected(null); setLoad((value) => value + 1); notify(message); };
  async function task(id: string) {
    try { await api('/tasks/' + id + '/complete','POST'); done('Đã hoàn tất nhắc việc.'); }
    catch (error) { notify((error as Error).message, true); }
  }
  return <div className="stack"><Header title="Lịch tuyển dụng" description="Quản lý lịch hẹn, khung giờ và nhắc việc theo giờ Việt Nam."
    actions={<>{manager(user) && <button className="button" onClick={() => setModal('slot')}><Clock3 size={16} /> Tạo khung giờ</button>}
      <button className="button primary" onClick={() => { setSelected(null); setModal('appointment'); }}><Plus size={18} /> Đặt lịch</button></>} />
    {!entries ? <DataState {...calendar} /> : <>
      <section className="card table-card"><CardHeader title="Lịch hẹn" description="Mở lịch để cập nhật khung giờ hoặc kết quả." />
        {entries.appointments.length ? <div className="table-scroll"><table><thead><tr><th>Ứng viên</th><th>Thời gian</th><th>Địa điểm</th><th>Trạng thái</th><th></th></tr></thead>
          <tbody>{entries.appointments.map((item: Row) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{vnDate(item.starts_at, true)}</td><td>{item.location ?? 'Chờ sắp xếp'}</td>
            <td><Badge state={item.status} /></td><td><button className="icon-button" aria-label={'Sửa lịch ' + item.name} onClick={() => { setSelected(item); setModal('appointment'); }}><ArrowUpRight size={17} /></button></td></tr>)}</tbody></table></div>
          : <Empty title="Chưa có lịch hẹn" description="Đặt lịch cho một ứng viên hoặc tạo yêu cầu sắp xếp." />}</section>
      <div className="dashboard-grid"><section className="card"><CardHeader title="Nhắc việc nội bộ" description="Việc ưu tiên và thời hạn liên hệ" />
        {entries.tasks.length ? <div className="simple-list inset">{entries.tasks.map((item: Row) => <div key={item.id}><span><strong>{item.title}</strong><small>{item.name} · {vnDate(item.due_at, true)}</small></span>
          <button className="icon-button tinted" aria-label="Hoàn tất việc" onClick={() => void task(item.id)}><Check size={17} /></button></div>)}</div> : <Empty title="Chưa có nhắc việc" />}</section>
        <section className="card"><CardHeader title="Khung giờ sẵn có" />
          {entries.slots.length ? <div className="simple-list inset">{entries.slots.map((item: Row) => <div key={item.id}><span><strong>{vnDate(item.starts_at, true)}</strong><small>{item.location}</small></span><Badge color={item.booked >= item.capacity ? 'amber' : 'mint'}>{item.booked}/{item.capacity}</Badge></div>)}</div> : <Empty title="Chưa có khung giờ" />}</section></div>
    </>}
    {modal === 'slot' && <Modal title="Tạo khung giờ" close={() => setModal('')}><Form label="Lưu khung giờ" onSave={async (data) => {
      await api('/slots','POST',{ starts_at: vnISO(String(data.get('start'))), ends_at: vnISO(String(data.get('end'))), location: data.get('location'), capacity: Number(data.get('capacity')) }); done('Đã tạo khung giờ.');
    }}><Field label="Bắt đầu · giờ Việt Nam"><input type="datetime-local" name="start" required defaultValue={vnInput(new Date(Date.now() + 86400000))} /></Field>
      <Field label="Kết thúc · giờ Việt Nam"><input type="datetime-local" name="end" required defaultValue={vnInput(new Date(Date.now() + 90000000))} /></Field>
      <Field label="Sức chứa"><input type="number" name="capacity" min="1" max="100" defaultValue="1" required /></Field>
      <Field label="Địa điểm"><input name="location" required /></Field></Form></Modal>}
    {modal === 'appointment' && <Modal title={selected ? 'Cập nhật lịch hẹn' : 'Đặt lịch'} close={() => { setModal(''); setSelected(null); }}>
      <Form label={selected ? 'Cập nhật lịch' : 'Lưu lịch'} onSave={async (data) => {
        const payload = { slot_id: data.get('slot') || null, note: data.get('note') ?? '' };
        await api(selected ? '/appointments/' + selected.id : '/appointments', selected ? 'PATCH' : 'POST',
          selected ? { ...payload, status: data.get('status') || undefined } : { ...payload, application_id: data.get('app') });
        done('Đã lưu lịch hẹn.');
      }}>
        {selected ? <Field label="Ứng viên" wide><input value={selected.name} readOnly /></Field> :
          <Field label="Nhu cầu ứng viên" wide><select name="app" value={appId} onChange={(event) => setAppId(event.target.value)} required><option value="">Chọn hồ sơ</option>
            {applications.data?.filter((entry) => !entry.redacted_at).map((item) => <option value={item.id} key={item.id}>{item.name} · {item.job_title ?? 'Chưa xác định đơn'}</option>)}</select></Field>}
        <Field label="Khung giờ" wide><select name="slot" defaultValue={selected?.slot_id ?? ''}><option value="">Yêu cầu sắp xếp lịch</option>
          {entries?.slots.map((item: Row) => <option value={item.id} key={item.id} disabled={item.booked >= item.capacity && item.id !== selected?.slot_id}>{vnDate(item.starts_at, true)} · {item.location} ({item.booked}/{item.capacity})</option>)}</select></Field>
        {selected && <Field label="Trạng thái" wide><select name="status" defaultValue={selected.status}>{['PROPOSED','CONFIRMED','CANCELLED','COMPLETED','NO_SHOW'].map((key) => <option value={key} key={key}>{names[key]}</option>)}</select></Field>}
        <Field label="Ghi chú" wide><textarea name="note" rows={2} maxLength={500} defaultValue={selected?.note ?? ''} /></Field>
      </Form>
      {manager(user) && selected?.status === 'CONFIRMED' && applications.data?.find((entry) => entry.id === selected.application_id)?.conversation_id && <div className="modal-body">
        <h3>Nhắc ứng viên theo điều kiện gửi</h3>
        <Form label="Lên lịch nhắc" onSave={async (data) => {
          const thread = applications.data!.find((entry) => entry.id === selected.application_id)!.conversation_id;
          await api('/conversations/' + thread + '/followup','POST',{ appointment_id: selected.id, due_at: vnISO(String(data.get('due'))) });
          done('Đã xếp hàng nhắc lịch, worker sẽ kiểm tra quyền khi gửi.');
        }}><Field label="Thời điểm · giờ Việt Nam" wide><input type="datetime-local" name="due" required defaultValue={vnInput(new Date(Date.now() + 60000))} /></Field></Form>
      </div>}
    </Modal>}
  </div>;
}
