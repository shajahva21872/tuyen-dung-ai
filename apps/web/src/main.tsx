import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight, Bell, Bot, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, ChevronDown, ChevronsUpDown,
  CircleHelp, ClipboardList, Command, FileText, LayoutDashboard, Link2, LogOut, Menu, MessagesSquare,
  Search, Sparkles, UsersRound, X,
} from 'lucide-react';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource/be-vietnam-pro/800.css';
import './styles.css';
import { Dashboard } from './dashboard';
import { Jobs } from './jobs';
import { Inbox } from './inbox';
import { Calendar, Candidates } from './crm';
import { Audit, Connections, Content, Onboarding, Reports, Settings, Team } from './workspace';
import { api, Avatar, Badge, DataState, Field, Form, manager, Modal, roleNames, useData, type AppConfig, type Session } from './ui';

const nav = [
  { label: 'Không gian làm việc', items: [
    { path: '/', name: 'Tổng quan', icon: LayoutDashboard },
    { path: '/jobs', name: 'Đơn tuyển dụng', icon: BriefcaseBusiness },
    { path: '/inbox', name: 'Hộp thư', icon: MessagesSquare, operator: true },
    { path: '/candidates', name: 'Ứng viên', icon: UsersRound, operator: true },
    { path: '/calendar', name: 'Lịch tuyển dụng', icon: CalendarDays, operator: true },
    { path: '/content', name: 'Nội dung & lịch đăng', icon: FileText },
    { path: '/reports', name: 'Báo cáo', icon: ChartNoAxesCombined },
  ] },
  { label: 'Quản trị', items: [
    { path: '/connections', name: 'Kết nối kênh', icon: Link2 },
    { path: '/team', name: 'Nhân viên', icon: UsersRound, operator: true },
    { path: '/settings', name: 'Thiết lập AI', icon: Bot, admin: true },
    { path: '/audit', name: 'Nhật ký hoạt động', icon: ClipboardList, admin: true },
  ] },
];
const allItems = nav.flatMap((group) => group.items);
function Brand() { return <div className="brand"><span className="brand-icon"><Sparkles size={21} strokeWidth={2.3} /></span><span>Tuyển Dụng <b>AI</b></span></div>; }
const demoUsers = [
  ['an-phat','admin@tuyendung.demo','Chủ tổ chức · An Phát'],
  ['an-phat','linh@tuyendung.demo','Nhân viên · An Phát'],
  ['an-phat','report@tuyendung.demo','Xem báo cáo · An Phát'],
  ['minh-ha','admin@tuyendung.demo','Chủ tổ chức · Minh Hà'],
];
const demoPassword = 'Demo2026@Ai';
function Login({ config, onLogin }: {config: AppConfig; onLogin: (session: Session) => void}) {
  const [org, setOrg] = useState(config.demo ? 'an-phat' : '');
  const [email, setEmail] = useState(config.demo ? demoUsers[0][1] : '');
  const [password, setPassword] = useState(config.demo ? demoPassword : '');
  return <main className="login-page">
    <section className="login-main"><Brand />
      <div className="login-form">
        <div className="login-kicker"><span className="tile-icon small tile-violet"><BriefcaseBusiness size={17} /></span> Không gian tuyển dụng</div>
        <h1>Đăng nhập</h1><p>Truy cập không gian làm việc của tổ chức để quản lý tuyển dụng.</p>
        <Form label={config.demo ? 'Vào bản demo' : 'Đăng nhập'} onSave={async () => {
          const session = await api('/login','POST',{ org, email, password }); onLogin(session);
        }}>
          {config.demo && <Field label="Tài khoản demo" wide><select value={org + ':' + email} onChange={(event) => {
            const [nextOrg,nextEmail] = event.target.value.split(':'); setOrg(nextOrg); setEmail(nextEmail); setPassword(demoPassword);
          }}>
            {!demoUsers.some(([slug, address]) => slug === org && address === email) && <option value={org + ':' + email}>Tài khoản khác</option>}
            {demoUsers.map(([slug, address, name]) => <option key={slug + address} value={slug + ':' + address}>{name}</option>)}</select></Field>}
          <Field label="Mã tổ chức" wide><input required autoComplete="organization" value={org} onChange={(event) => setOrg(event.target.value)} /></Field>
          <Field label="Email" wide><input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
          <Field label="Mật khẩu" wide><input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
        </Form>
        {config.demo && <p className="demo-login-note"><Badge color="violet">DEMO</Badge> Dữ liệu minh họa · Không cần API key</p>}
      </div>
      <span className="login-footer">Tuyển Dụng AI · Không gian tuyển dụng</span>
    </section>
    <section className="login-visual"><div className="login-orbit lo-one" /><div className="login-orbit lo-two" /><div className="login-orbit lo-three" />
      <div className="login-visual-content"><div className="login-spark"><Sparkles size={46} strokeWidth={1.5} /></div>
        <h2>Quản lý tuyển dụng<br />từ một nơi</h2><p>Từ đơn đã duyệt, hội thoại đầu tiên đến lịch hẹn và kết quả tuyển dụng.</p>
        <div className="login-steps"><span><MessagesSquare size={20} /> Tư vấn</span><span><UsersRound size={20} /> Phân công</span><span><CalendarDays size={20} /> Đặt lịch</span></div>
      </div>
    </section>
  </main>;
}

function Application() {
  const path = location.pathname.replace(/\/$/, '') || '/';
  const [session, setSession] = useState<Session | null | undefined>();
  const [initError, setInitError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const toastTimer = useRef<number>(0);
  const config = useData<AppConfig>('/config');
  const readiness = useData<{ ok: boolean }>(session ? '/ready' : null, refresh);
  useEffect(() => {
    api<Session>('/session').then(setSession).catch((error: Error) => {
      if (error.name === 'AuthenticationError') setSession(null);
      else setInitError(error.message);
    });
  }, []);
  useEffect(() => {
    if (!session || session.role === 'VIEWER') return;
    const stream = new EventSource('/api/events');
    const reload = () => setRefresh((value) => value + 1);
    stream.addEventListener('refresh', reload);
    return () => stream.close();
  }, [session]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); setSearch(''); }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function notify(text: string, bad?: boolean) {
    setToast({ text, bad }); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(null), 4800);
  }
  async function logout() {
    try { await api('/logout','POST'); setMenu(''); setSession(null); history.replaceState(null,'','/'); }
    catch (error) { notify((error as Error).message, true); }
  }
  if (initError || config.error) return <div className="app-loading"><Brand /><DataState error={initError || config.error} retry={() => location.reload()} /></div>;
  if (!config.data || session === undefined) return <div className="app-loading"><Brand /><DataState /></div>;
  if (!session) return <Login config={config.data} onLogin={(value) => { setSession(value); if (path !== '/') location.assign('/'); }} />;
  const user = session;
  const cfg = config.data;
  const props = { user, refresh, notify };
  const allowed = allItems.filter((item) => (!item.operator || user.role !== 'VIEWER') && (!item.admin || manager(user)));
  const page = allItems.find((item) => item.path === path);
  const active = page?.name ?? (path === '/onboarding' ? 'Bắt đầu' : 'Tổng quan');
  const routes: Record<string, React.ReactNode> = {
    '/': <Dashboard user={user} refresh={refresh} />, '/jobs': <Jobs {...props} />, '/inbox': <Inbox {...props} config={cfg} />,
    '/candidates': <Candidates {...props} />, '/calendar': <Calendar {...props} />, '/content': <Content {...props} />,
    '/reports': <Reports {...props} />, '/connections': <Connections {...props} config={cfg} />, '/team': <Team {...props} />,
    '/settings': <Settings {...props} />, '/audit': <Audit {...props} />, '/onboarding': <Onboarding user={user} config={cfg} />,
  };
  return <div className="app-shell">
    {drawer && <button className="drawer-scrim" aria-label="Đóng điều hướng" onClick={() => setDrawer(false)} />}
    <aside className={'sidebar' + (drawer ? ' drawer-open' : '')}>
      <a className="brand-link" href="/" aria-label="Tổng quan Tuyển Dụng AI"><Brand /></a>
      <div className="org-switch">
        <button className="org-button" onClick={() => setMenu(menu === 'org' ? '' : 'org')} aria-expanded={menu === 'org'}>
          <span className="org-icon">{user.org_name.split(' ').slice(-2).map((word) => word[0]).join('')}</span>
          <span><strong>{user.org_name}</strong><small>{cfg.demo ? 'Không gian demo' : 'Tổ chức'}</small></span><ChevronsUpDown size={15} />
        </button>
        {menu === 'org' && <div className="popover sidebar-popover"><strong>{user.org_name}</strong><p>Đổi tổ chức bằng cách đăng nhập với mã tổ chức khác.</p><button className="button small" onClick={() => void logout()}><LogOut size={15} /> Đăng xuất</button></div>}
      </div>
      <nav className="sidebar-nav">{nav.map((group) => <div className="nav-group" key={group.label}>
        <p>{group.label}</p>{group.items.filter((item) => allowed.includes(item)).map(({ path: href, icon: Icon, name }) => <a key={href} href={href} className={'nav-item' + (href === path ? ' nav-active' : '')} aria-current={href === path ? 'page' : undefined}><Icon size={19} strokeWidth={1.85} /><span>{name}</span></a>)}</div>)}</nav>
      <div className="side-bottom">
        <a href="/onboarding" className={'nav-item' + (path === '/onboarding' ? ' nav-active' : '')}><CircleHelp size={19} strokeWidth={1.85} /> Bắt đầu</a>
        <div className="user-wrap">
          <button className="account" aria-expanded={menu === 'user'} onClick={() => setMenu(menu === 'user' ? '' : 'user')}><Avatar name={user.name} seed={0} /><span><strong>{user.name}</strong><small>{roleNames[user.role]}</small></span><ChevronDown size={15} /></button>
          {menu === 'user' && <div className="popover account-popover"><button className="button" onClick={() => void logout()}><LogOut size={16} /> Đăng xuất</button></div>}
        </div>
      </div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="crumb"><button className="icon-button menu-toggle" aria-label="Mở điều hướng" onClick={() => setDrawer(!drawer)}><Menu size={23} /></button>
          <span className="crumb-parent">Không gian làm việc</span><span className="crumb-slash">/</span><strong>{active}</strong></div>
        <div className="top-actions">
          <button className="top-search" onClick={() => setSearch('')} aria-label="Tìm chức năng"><Search size={17} /><span>Tìm chức năng</span><kbd><Command size={12} /> K</kbd></button>
          {cfg.demo && <Badge color="violet">DEMO</Badge>}
          <div className="top-popover-anchor"><button className="icon-button notification" aria-label="Thông báo hệ thống" aria-expanded={menu === 'bell'} onClick={() => setMenu(menu === 'bell' ? '' : 'bell')}><Bell size={19} /><i /></button>
            {menu === 'bell' && <div className="popover notifications"><strong>Trạng thái hệ thống</strong>
              <p>{readiness.error ? 'Cần kiểm tra kết nối hệ thống.' : readiness.data?.ok ? 'Ứng dụng và cơ sở dữ liệu hoạt động.' : 'Đang kiểm tra kết nối…'}</p>
              {cfg.demo && <p>Fanpage và nội dung gửi được mô phỏng.</p>}<a href="/connections" className="text-link">Xem kết nối <ArrowRight size={15} /></a></div>}
          </div>
        </div>
      </header>
      <main className="main-content">{(!page || allowed.includes(page)) ? (routes[path] ?? routes['/']) : <DataState error="Bạn không có quyền mở màn hình này." />}</main>
    </div>
    {search !== null && <Modal title="Tìm chức năng" close={() => setSearch(null)}><div className="modal-body stack tight">
      <label className="search"><Search size={17} /><input value={search} autoFocus onChange={(event) => setSearch(event.target.value)} placeholder="Nhập tên chức năng…" /></label>
      <div className="simple-list">{allowed.filter((item) => item.name.toLowerCase().includes(search.toLowerCase())).map(({ path: href, icon: Icon, name }) =>
        <a href={href} key={href}><span className="inline"><Icon size={17} /> {name}</span><ArrowRight size={16} /></a>)}</div></div></Modal>}
    {toast && <div className={'toast' + (toast.bad ? ' toast-error' : '')} role="status"><strong>{toast.text}</strong><button aria-label="Đóng thông báo" className="icon-button" onClick={() => setToast(null)}><X size={16} /></button></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<Application />);
