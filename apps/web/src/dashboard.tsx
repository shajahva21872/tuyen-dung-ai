import { useMemo, useState } from 'react';
import { Activity, ArrowRight, ArrowUpRight, BriefcaseBusiness, CalendarDays, FilePlus2, MessageCircle, MessagesSquare, Radio, Sparkles, UsersRound, Zap } from 'lucide-react';
import { Avatar, Badge, CardHeader, DataState, Empty, LinkButton, Select, manager, number, useData, vnClock, vnDate, type Row, type Session } from './ui';

const chartWidth = 640;
const chartHeight = 211;
const green = '#2bbea1';
const violet = '#6749ea';
function path(points: [number, number][]) {
  if (!points.length) return '';
  return points.reduce((previous, point, i) => {
    if (!i) return 'M ' + point.join(' ');
    const left = points[i - 1];
    const mid = (left[0] + point[0]) / 2;
    return previous + ` C ${mid} ${left[1]}, ${mid} ${point[1]}, ${point[0]} ${point[1]}`;
  }, '');
}
export function Chart({ series }: { series: Row[] }) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const display = series;
  const labelEvery = Math.ceil(display.length / 8);
  const ymax = Math.max(4, Math.ceil(Math.max(...display.map((day) => Math.max(day.count, day.people)), 0) / 4) * 4);
  const start = 37, end = chartWidth - 18, top = 16, bottom = 178;
  const x = (i: number) => start + (end - start) * (display.length <= 1 ? 0.5 : i / (display.length - 1));
  const y = (value: number) => bottom - (bottom - top) * value / ymax;
  const line = display.map((day, i): [number, number] => [x(i), y(day.count)]);
  const peopleLine = display.map((day, i): [number, number] => [x(i), y(day.people)]);
  const shape = path(line);
  return <div className="chart-box">
    <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="trend-chart" role="img" aria-label="Biểu đồ nhu cầu và ứng viên theo ngày">
      <defs><linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7155ef" stopOpacity=".20" /><stop offset="100%" stopColor="#7155ef" stopOpacity=".015" /></linearGradient></defs>
      {[0,1,2,3,4].map((step) => <g key={step}><line x1={start} y1={y(ymax * step / 4)} x2={end} y2={y(ymax * step / 4)} stroke="#eaebf3" strokeDasharray={step ? '4 5' : undefined} />
        <text x={start - 12} y={y(ymax * step / 4) + 4} textAnchor="end">{ymax * step / 4}</text></g>)}
      {line.length > 0 && <path d={shape + ` L ${line.at(-1)![0]} ${bottom} L ${line[0][0]} ${bottom} Z`} fill="url(#trend-fill)" />}
      <path d={path(peopleLine.map(([xp, yp], index) => [xp, yp + (display[index].count === display[index].people && display[index].people ? 4 : 0)]))} fill="none" stroke={green} strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />
      <path d={shape} fill="none" stroke={violet} strokeWidth="3" strokeLinecap="round" />
      {display.map((day, i) => <g key={day.day}>
        {i % labelEvery === 0 && <text x={x(i)} y="203" textAnchor="middle">{day.day.slice(8)}/{day.day.slice(5, 7)}</text>}
        {(display.length <= 15 || highlight === i) && <circle cx={x(i)} cy={y(day.count)} r={highlight === i ? 6 : 3.5} fill="white" stroke={violet} strokeWidth="2" />}
        <rect x={x(i) - Math.min(21, (end - start) / Math.max(display.length - 1, 1) / 2)} y="0"
          width={Math.min(42, (end - start) / Math.max(display.length - 1, 1))} height={bottom} fill="transparent" onMouseMove={() => setHighlight(i)} onMouseLeave={() => setHighlight(null)}>
          <title>{day.day} · {day.count} nhu cầu · {day.people} ứng viên trong ngày</title></rect>
      </g>)}
    </svg>
    {highlight != null && display[highlight] && <div className="chart-tooltip">{display[highlight].day} · {display[highlight].count} nhu cầu</div>}
  </div>;
}

function Metric({ label, value, note, icon: Icon, color, href }: { label: string; value: string | number; note: string; icon: typeof UsersRound; color: string; href: string }) {
  return <a className="metric card" href={href}><div className="metric-top"><span className={'tile-icon tile-' + color}><Icon size={20} strokeWidth={2.1} /></span><ArrowUpRight className="metric-arrow" size={17} /></div>
    <div className="metric-label">{label}</div><strong>{value}</strong><div className="metric-note">{note}</div></a>;
}
export function Dashboard({ user, refresh }: { user: Session; refresh: number }) {
  const [days, setDays] = useState('7');
  const report = useData<Row>('/reports?days=' + days, refresh);
  const inbox = useData<Row[]>(user.role === 'VIEWER' ? null : '/inbox', refresh);
  const jobs = useData<Row[]>('/jobs', refresh);
  const date = useMemo(() => new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()), []);
  if (!report.data) return <DataState {...report} />;
  const { counts, inbox: stats, ops, series, source, active_jobs: activeJobs } = report.data;
  const shortName = user.name.split(' ').slice(-2).join(' ');
  const handoff = stats.handoff;
  const sources = source as Row[];
  return <div className="dashboard stack">
    <section className="hero">
      <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" /><div className="hero-orbit orbit-three" />
      <div className="hero-spark h-spark-one">✦</div><div className="hero-spark h-spark-two">✧</div><div className="hero-spark h-spark-three">✦</div>
      <div className="hero-art" aria-hidden="true"><div className="hero-art-inner"><Sparkles size={45} strokeWidth={1.35} /></div></div>
      <div className="hero-content"><div className="hero-date"><CalendarDays size={15} />{date}</div>
        <h1>Xin chào, {shortName}! <span className="hero-wave" aria-hidden>👋</span></h1>
        <p>Theo dõi hoạt động tuyển dụng và xử lý những việc cần ưu tiên.</p>
        {manager(user) && <a href="/jobs?new=1" className="button hero-button"><FilePlus2 size={17} /> Tạo đơn tuyển <ArrowRight size={16} /></a>}
      </div>
    </section>
    <div className="section-heading"><div><h2>Tổng quan tuyển dụng</h2><p>Tình hình hoạt động của tổ chức</p></div>
      <Select label="Khoảng thời gian" value={days} setValue={setDays} options={ [['7','7 ngày qua'],['14','14 ngày qua'],['30','30 ngày qua'],['90','90 ngày qua']] } /></div>
    <div className="metric-grid">
      <Metric label="Đơn đang tuyển" value={number(activeJobs)} icon={BriefcaseBusiness} color="violet" href="/jobs" note={jobs.data ? number(jobs.data.length) + ' đơn trong kho' : 'Đã duyệt và còn hiệu lực'} />
      <Metric label="Ứng viên quan tâm" value={number(counts.unique_people)} icon={UsersRound} color="blue" href={user.role === 'VIEWER' ? '/reports' : '/candidates'} note={number(counts.applications) + ' nhu cầu tuyển dụng'} />
      <Metric label="Hội thoại đang chờ" value={number(stats.waiting)} icon={MessagesSquare} color="amber" href={user.role === 'VIEWER' ? '/reports' : '/inbox'} note={handoff ? handoff + ' hội thoại chờ nhân viên' : 'Hội thoại chưa trả lời'} />
      <Metric label="Lịch hẹn tuyển dụng" value={number(counts.appointments)} icon={CalendarDays} color="mint" href={user.role === 'VIEWER' ? '/reports' : '/calendar'} note="Trong nhóm nhu cầu của kỳ" />
    </div>
    <div className="dashboard-grid">
      <section className="card chart-card">
        <CardHeader title="Xu hướng tuyển dụng" description="Nhu cầu mới và ứng viên theo ngày" action={<span className="plain-icon"><Activity size={18} /></span>} />
        <div className="chart-legend"><span><i style={{ background: violet }} /> Nhu cầu mới</span><span><i style={{ background: green }} /> Ứng viên theo ngày</span></div>
        <Chart series={series} />
      </section>
      <section className="card attention-card">
        <CardHeader title="Cần xử lý" description="Các mục cần chú ý hôm nay" action={<span className="tile-icon small tile-amber"><Zap size={17} /></span>} />
        <div className="attention-list">
          <a href={user.role === 'VIEWER' ? '/reports' : '/inbox?unread=true'}><span className="tile-icon small tile-amber"><MessageCircle size={17} /></span><span><strong>Hội thoại chưa trả lời</strong><small>Hộp thư tuyển dụng</small></span><b>{stats.waiting}</b><ArrowUpRight size={15} /></a>
          <a href={user.role === 'VIEWER' ? '/reports' : '/inbox?status=HANDOFF_PENDING'}><span className="tile-icon small tile-violet"><UsersRound size={17} /></span><span><strong>Chờ người tiếp quản</strong><small>Yêu cầu hỗ trợ từ AI</small></span><b>{handoff}</b><ArrowUpRight size={15} /></a>
          <a href="/connections"><span className="tile-icon small tile-blue"><Radio size={17} /></span><span><strong>Vấn đề kết nối</strong><small>Trạng thái các kênh</small></span><b>{ops?.connection_errors ?? '—'}</b><ArrowUpRight size={15} /></a>
        </div>
        <LinkButton href="/reports">Xem báo cáo</LinkButton>
      </section>
    </div>
    <div className="dashboard-grid bottom-grid">
      {user.role !== 'VIEWER' && <section className="card recent-card">
        <CardHeader title="Hội thoại gần đây" description="Hoạt động mới trong hộp thư" action={<LinkButton href="/inbox">Mở hộp thư</LinkButton>} />
        {inbox.error ? <DataState {...inbox} /> : inbox.data?.length ? <div className="recent-list">{inbox.data.slice(0, 4).map((entry, i) =>
          <a href={'/inbox?id=' + entry.id} className="recent-row" key={entry.id}><Avatar name={entry.name} seed={i} /><div className="recent-text"><strong>{entry.name}</strong><small>{entry.snippet}</small></div>
            <Badge state={entry.status} /><time>{vnClock(entry.updated_at)}</time></a>)}</div> : <Empty title="Chưa có hội thoại" />}
      </section>}
      <section className="card source-card"><CardHeader title="Nguồn ứng viên" description="Theo nhu cầu trong kỳ" />
        {sources.length ? sources.map((entry) => <div className="source-row" key={entry.source}><div><span className="social-icon">f</span><strong>{entry.source}</strong><b>{number(entry.count)}</b></div><div className="progress"><i style={{ width: Math.round(entry.count / counts.applications * 100) + '%' }} /></div></div>)
          : <Empty title="Chưa có nguồn ứng viên" />}
        <small className="muted">Dữ liệu từ {vnDate(report.data.from)} đến {vnDate(report.data.until)}</small>
      </section>
    </div>
  </div>;
}
