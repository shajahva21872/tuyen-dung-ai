import { useState } from 'react';
import { ArrowUpRight, BriefcaseBusiness, Building2, ClipboardList, Factory, MapPin, Package, Plus, Search, UsersRound } from 'lucide-react';
import { api, Badge, DataState, Empty, Field, Form, Header, manager, Modal, number, Pager, Select, useData, vnDate, vnInput, vnISO, type Notify, type Row, type Session } from './ui';

const factsText: [string, string][] = [
  ['title','Vị trí công việc'],['enterprise','Doanh nghiệp'],['factory','Nhà máy'],['agency','Đơn vị tuyển dụng'],
  ['address','Địa chỉ làm việc'],['area','Khu vực tìm kiếm'],['shift','Ca làm'],['contract','Loại hợp đồng'],['recruiter','Người phụ trách'],
  ['source','Nguồn thông tin'],['meals','Ăn ca'],['housing','Chỗ ở / ký túc xá'],['shuttle','Xe đưa đón'],
  ['deductions','Chi phí và khấu trừ'],['documents','Hồ sơ cần chuẩn bị'],['meeting_location','Điểm hẹn'],['contact','Đầu mối liên hệ'],
];
const factsNumbers: [string, string][] = [
  ['quantity','Số lượng dự kiến'],['base_salary','Lương cơ bản'],['allowance','Phụ cấp'],['bonus','Thưởng'],
  ['overtime','Thu nhập do tăng ca'],['total_min','Tổng thu nhập từ'],['total_max','Tổng thu nhập đến'],
];
const jobIcons = [Factory, Package, Building2, ClipboardList];
export function Jobs({ user, refresh, notify }: { user: Session; refresh: number; notify: Notify }) {
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<Row | null>(new URLSearchParams(location.search).has('new') && manager(user) ? {} : null);
  const [view, setView] = useState<Row | null>(null);
  const [load, setLoad] = useState(0);
  const jobs = useData<Row[]>('/jobs', refresh + load);
  const team = useData<Row[]>(view && manager(user) ? '/team' : null, refresh);
  const versions = useData<Row[]>(view && manager(user) ? '/jobs/' + view.id + '/versions' : null, refresh + load);
  const active = view && (jobs.data?.find((row) => row.id === view.id) ?? view);
  const rows = jobs.data?.filter((job) => (filter === 'ALL' || job.status === filter)
    && [job.code,job.facts.title,job.facts.enterprise,job.facts.area].join(' ').toLowerCase().includes(search.toLowerCase()));
  const updated = () => setLoad((value) => value + 1);
  async function transition(job: Row, action: string) {
    try {
      await api('/jobs/' + job.id + '/transition','POST',{ action, version: job.latest_version });
      updated(); notify('Đã cập nhật đơn tuyển.');
    } catch (error) { notify((error as Error).message, true); }
  }
  return <div className="stack">
    <Header title="Đơn tuyển dụng" description="Quản lý vị trí, dữ kiện đã xác minh và lịch sử phiên bản." actions={manager(user) && <button className="button primary" onClick={() => setEdit({})}><Plus size={18} /> Tạo đơn tuyển</button>} />
    <section className="card table-card">
      <div className="table-tools"><label className="search"><Search size={17} /><input aria-label="Tìm đơn tuyển" placeholder="Tìm mã đơn, vị trí, doanh nghiệp…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <Select value={filter} setValue={setFilter} label="Trạng thái đơn" options={ [['ALL','Tất cả trạng thái'],['ACTIVE','Đang tuyển'],['DRAFT','Bản nháp'],['PENDING_REVIEW','Chờ duyệt'],['PAUSED','Đã tạm dừng'],['CLOSED','Đã đóng'],['EXPIRED','Hết hạn']] } /></div>
      {!rows ? <DataState {...jobs} /> : rows.length === 0 ? <Empty title="Không tìm thấy đơn tuyển" /> :
        <div className="table-scroll"><table><thead><tr><th>Vị trí tuyển dụng</th><th>Khu vực làm việc</th><th>Chỉ tiêu</th><th>Trạng thái</th><th>Hiệu lực đến</th><th><span className="visually-hidden">Chi tiết</span></th></tr></thead>
          <tbody>{rows.map((row, index) => {
            const Icon = jobIcons[index % jobIcons.length];
            return <tr key={row.id}><td><div className="table-primary"><span className={'tile-icon tile-' + ['violet','blue','mint','amber'][index % 4]}><Icon size={19} /></span>
              <span><button className="bare strong left" onClick={() => setView(row)}>{row.facts.title}</button><small>{row.code} · {row.facts.enterprise}</small></span></div></td>
              <td><span className="inline"><MapPin size={14} />{row.facts.area ?? '—'}</span></td><td>{row.facts.quantity ?? '—'}</td><td><Badge state={row.status} /></td>
              <td>{vnDate(row.valid_until)}</td><td><button className="icon-button" aria-label={'Xem ' + row.facts.title} onClick={() => setView(row)}><ArrowUpRight size={17} /></button></td></tr>;
          })}</tbody></table></div>}
      <Pager count={rows?.length ?? 0} suffix="đơn tuyển" />
    </section>
    {active && <Modal title={active.facts.title} close={() => setView(null)} wide>
      <div className="modal-body stack tight">
        <div className="inline wrap"><Badge state={active.status} /><span className="muted">{active.code} · Phiên bản {active.latest_version}</span></div>
        <div className="detail-grid">
          {[...factsText.filter(([key]) => key !== 'title'), ...factsNumbers, ['conditions','Điều kiện thu nhập'], ['verified_on','Ngày xác minh']].map(([key, label]) =>
            <div key={key}><small>{label}</small><strong>{active.facts[key] == null ? 'Chưa xác minh' : typeof active.facts[key] === 'number' ? number(active.facts[key]) + (key !== 'quantity' ? ' ₫' : '') : active.facts[key]}</strong></div>)}
        </div>
        <div className="detail-grid">
          <div><small>Kỳ lương</small><strong>{{ HOUR: 'Theo giờ', DAY: 'Theo ngày', MONTH: 'Theo tháng' }[active.facts.unit as 'HOUR' | 'DAY' | 'MONTH'] ?? 'Chưa xác minh'}</strong></div>
          <div><small>Gross / net</small><strong>{active.facts.tax ?? 'Chưa xác minh'}</strong></div>
          <div><small>Người duyệt</small><strong>{team.data?.find((person) => person.id === active.approved_by)?.name ?? (active.approved_at ? 'Đã duyệt' : 'Chưa duyệt')}</strong></div>
        </div>
        {active.facts.description && <p className="muted">{active.facts.description}</p>}
        {versions.data && <div><h3>Lịch sử phiên bản</h3><div className="simple-list">{versions.data.map((version) => <div key={version.version}>
          <span>Phiên bản {version.version} · {version.facts.title}</span><Badge state={version.state} /><small>{vnDate(version.approved_at)}</small>
        </div>)}</div></div>}
        {manager(user) && <div className="form-actions wrap">
          <button className="button" onClick={() => { setEdit(active); setView(null); }}>Tạo phiên bản mới</button>
          {active.status === 'DRAFT' && <button className="button primary" onClick={() => void transition(active, 'submit')}>Gửi duyệt</button>}
          {active.status === 'PENDING_REVIEW' && <button className="button primary" onClick={() => void transition(active, 'approve')}>Duyệt đơn</button>}
          {active.status === 'ACTIVE' && <button className="button" onClick={() => void transition(active, 'pause')}>Tạm dừng</button>}
          {active.status === 'PAUSED' && <button className="button primary" onClick={() => void transition(active, 'resume')}>Mở lại</button>}
          {active.status !== 'CLOSED' && <button className="button danger" onClick={() => { if (window.confirm('Đóng đơn tuyển này?')) void transition(active, 'close'); }}>Đóng đơn</button>}
        </div>}
      </div></Modal>}
    {edit && <Modal title={edit.id ? 'Tạo phiên bản đơn tuyển' : 'Tạo đơn tuyển'} close={() => setEdit(null)} wide>
      <Form cancel={() => setEdit(null)} label="Lưu bản nháp" onSave={async (form) => {
        const facts: Row = {};
        for (const [key] of factsText) facts[key] = String(form.get(key) ?? '').trim() || null;
        for (const [key] of factsNumbers) facts[key] = form.get(key) ? Number(form.get(key)) : null;
        for (const key of ['unit','tax','description','conditions','verified_on']) facts[key] = form.get(key) || null;
        await api(edit.id ? '/jobs/' + edit.id : '/jobs', edit.id ? 'PUT' : 'POST', { code: form.get('code'), facts, expected_version: edit.latest_version,
          valid_from: vnISO(String(form.get('valid_from'))), valid_until: vnISO(String(form.get('valid_until'))) });
        setEdit(null); updated(); notify('Đã lưu phiên bản nháp.');
      }}>
        <Field label="Mã đơn"><input name="code" required maxLength={32} defaultValue={edit.code} placeholder="Ví dụ AP-104" /></Field>
        <Field label="Ngày xác minh"><input type="date" name="verified_on" defaultValue={edit.facts?.verified_on ?? ''} /></Field>
        {factsText.map(([key, label]) => <Field label={label} key={key}><input name={key} required={['title','enterprise','source'].includes(key)} defaultValue={edit.facts?.[key] ?? ''} maxLength={250} /></Field>)}
        <Field label="Mô tả công việc" wide><textarea name="description" rows={2} defaultValue={edit.facts?.description ?? ''} /></Field>
        {factsNumbers.map(([key, label]) => <Field label={label} key={key}><input type="number" min="0" name={key} defaultValue={edit.facts?.[key] ?? ''} /></Field>)}
        <Field label="Kỳ lương"><select name="unit" defaultValue={edit.facts?.unit ?? ''}><option value="">Chưa xác minh</option><option value="HOUR">Giờ</option><option value="DAY">Ngày</option><option value="MONTH">Tháng</option></select></Field>
        <Field label="Gross / net"><select name="tax" defaultValue={edit.facts?.tax ?? ''}><option value="">Chưa xác minh</option><option>GROSS</option><option>NET</option></select></Field>
        <Field label="Điều kiện để đạt thu nhập" wide><textarea name="conditions" rows={2} defaultValue={edit.facts?.conditions ?? ''} /></Field>
        <Field label="Hiệu lực từ · giờ Việt Nam"><input type="datetime-local" name="valid_from" required defaultValue={vnInput(edit.valid_from ?? new Date())} /></Field>
        <Field label="Hiệu lực đến · giờ Việt Nam"><input type="datetime-local" name="valid_until" required defaultValue={vnInput(edit.valid_until ?? new Date(Date.now() + 30 * 86400000))} /></Field>
      </Form>
    </Modal>}
  </div>;
}

export function JobSummary({ job }: { job: Row }) {
  return <div className="job-summary">
    <span className="tile-icon small tile-violet"><BriefcaseBusiness size={17} /></span>
    <div><strong>{job.facts.title}</strong><small>{job.code} · Phiên bản {job.version}</small></div>
    <span className="muted inline"><UsersRound size={14} />{job.facts.quantity ?? '—'}</span>
  </div>;
}
