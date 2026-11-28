import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Boxes, ClipboardList, FileInput, FileWarning, Layers, LogOut, Menu, RefreshCw, Settings, ShoppingCart, X } from 'lucide-react';
import { ApiError, api, scoped } from '@/lib/api';
import { ToastProvider, useToast } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { OrdersView, OrderDetail } from '@/pages/Orders';
import { ImportsView } from '@/pages/Imports';
import { CasesView } from '@/pages/Cases';
import { CatalogView, ReportsView, SettingsView } from '@/pages/Workspace';
import type { Session, Workspace } from '@/types';

const pages = [
  { id: 'orders', title: 'Đơn hàng', sub: 'Tiếp nhận và điều phối đơn theo kênh, shop', icon: ShoppingCart },
  { id: 'allocation', title: 'Hàng chờ & phân bổ', sub: 'Ánh xạ, kiểm tra khả dụng và giữ tồn', icon: Boxes },
  { id: 'imports', title: 'Nhập dữ liệu', sub: 'Kiểm tra trước khi ghi nhận · Lịch sử batch', icon: FileInput },
  { id: 'cases', title: 'Hồ sơ ngoại lệ', sub: 'Nhận việc, phê duyệt và xác minh kết quả', icon: FileWarning },
  { id: 'catalog', title: 'Catalog & tồn tối thiểu', sub: 'SKU, ánh xạ kênh và Inventory Lite', icon: Layers },
  { id: 'reports', title: 'Báo cáo OMS', sub: 'Kết quả theo kỳ và phạm vi nguồn', icon: ClipboardList },
  { id: 'settings', title: 'Cấu hình & lịch sử', sub: 'Nguồn local, checkpoint và nhật ký nghiệp vụ', icon: Settings },
] as const;
type Page = typeof pages[number]['id'];

function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('admin'); const [password, setPassword] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await api('/login', { username, password }); onLogin(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không kết nối được API local.'); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen grid place-items-center p-6 bg-ink-50"><form onSubmit={submit} className="card p-8 max-w-md w-full space-y-5">
    <div className="w-11 h-11 rounded-xl bg-brand-600 text-white grid place-items-center"><Boxes size={24} /></div>
    <div><h1 className="text-2xl">NexusOMS Local</h1><p className="text-sm text-ink-500 mt-2">OMS standalone · Dữ liệu lưu trên máy này</p></div>
    <label className="block">Tài khoản<input className="input mt-2" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required /></label>
    <label className="block">Mật khẩu<input type="password" className="input mt-2" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <button className="btn-primary w-full" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
    <div className="rounded-lg bg-ink-50 p-4 text-sm space-y-2">
      <p className="text-xs font-medium text-ink-500">Tài khoản mẫu dành cho bản local</p>
      <p>Tài khoản: <span className="font-mono">admin, checker, ops, viewer</span></p>
      <p>Mật khẩu chung: <span className="font-mono font-semibold select-all">LocalOms!2026</span></p>
    </div>
  </form></main>;
}
function AppInner() {
  const toast = useToast(); const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true); const [bootError, setBootError] = useState('');
  const [shopId, setShopId] = useState(''); const [data, setData] = useState<Workspace | null>(null);
  const [page, setPage] = useState<Page>('orders'); const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(''); const [mobile, setMobile] = useState(false);
  const [loading, setLoading] = useState(false); const [dataError, setDataError] = useState(''); const generation = useRef(0);
  const loadSession = useCallback(async () => {
    setBootError('');
    try { const result = await api<Session>('/session'); setSession(result); setShopId(result.shops[0]?.id || ''); }
    catch (e) { if (!(e instanceof ApiError && e.status === 401)) setBootError('Chưa kết nối được API local. Kiểm tra tiến trình tại cổng 5080.'); setSession(null); }
    finally { setBooting(false); }
  }, []);
  useEffect(() => { void loadSession(); }, [loadSession]);
  const refresh = useCallback(async () => {
    if (!shopId) return;
    const current = ++generation.current; setLoading(true); setDataError('');
    try { const result = await api<Workspace>(scoped('/workspace', shopId)); if (current === generation.current) setData(result); }
    catch (e) { if (current === generation.current) { setDataError(e instanceof Error ? e.message : 'Không tải được dữ liệu.'); if (e instanceof ApiError && e.status === 401) { setSession(null); setData(null); } } }
    finally { if (current === generation.current) setLoading(false); }
  }, [shopId]);
  useEffect(() => { setData(null); setSelected(''); void refresh(); }, [refresh]);
  async function run(work: () => Promise<unknown>, message = 'Đã ghi nhận.') {
    try { await work(); await refresh(); toast(message); }
    catch (e) { toast(e instanceof Error ? e.message : 'Thao tác thất bại.', 'error'); await refresh(); }
  }
  if (booting) return <div className="p-12 text-center" role="status">Đang kiểm tra phiên local…</div>;
  if (!session) return <>{bootError && <div role="alert" className="bg-amber-50 p-3 text-center text-sm">{bootError} <button className="underline" onClick={loadSession}>Thử lại</button></div>}<Login onLogin={loadSession} /></>;
  const meta = pages.find(p => p.id === page)!; const order = data?.orders.find(o => o.id === selected);
  const changePage = (next: Page) => { setPage(next); setSearch(''); setMobile(false); };
  return <div className="min-h-screen flex bg-ink-50">
    {mobile && <button aria-label="Đóng điều hướng" className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setMobile(false)} />}
    <aside className={`fixed inset-y-0 left-0 z-40 w-64 bg-ink-950 text-white flex flex-col transition-transform lg:translate-x-0 ${mobile ? 'translate-x-0' : '-translate-x-full'}`}>
      <div className="px-6 py-7 flex items-center gap-3"><div className="bg-brand-600 p-2 rounded-lg"><Boxes size={22} /></div><div><strong className="text-lg tracking-tight">NexusOMS</strong><div className="text-xs text-ink-300 mt-1">Standalone / Local</div></div><button className="lg:hidden ml-auto" aria-label="Đóng menu" onClick={() => setMobile(false)}><X size={18}/></button></div>
      <p className="px-6 text-[10px] uppercase tracking-[.15em] text-ink-400 mb-3">Vận hành đơn hàng</p>
      <nav aria-label="Điều hướng chính" className="px-3 space-y-1 flex-1">{pages.map(p => <button key={p.id} onClick={() => changePage(p.id)} aria-current={page === p.id ? 'page' : undefined} className={`w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm text-left ${page === p.id ? 'bg-brand-600 text-white' : 'text-ink-300 hover:bg-ink-800'}`}><p.icon size={18}/>{p.title}</button>)}</nav>
      <div className="m-4 p-3 rounded-lg bg-ink-900 text-xs text-ink-300 leading-5">Một nguồn tồn có thẩm quyền.<br/>Không có kết nối sàn trực tiếp.</div>
      <div className="p-5 border-t border-ink-800 flex items-center justify-between"><div><p className="text-sm">{session.user.name}</p><p className="text-xs text-ink-400 mt-1">{session.user.role}</p></div><button aria-label="Đăng xuất" onClick={() => run(async () => { await api('/logout', {}); setSession(null); setData(null); setShopId(''); })}><LogOut size={18}/></button></div>
    </aside>
    <div className="lg:ml-64 min-w-0 flex-1">
      <header className="bg-white border-b border-ink-200 px-5 lg:px-8 py-5 flex flex-wrap items-center gap-4">
        <button className="lg:hidden" aria-label="Mở menu" onClick={() => setMobile(true)}><Menu size={22}/></button>
        <div className="flex-1 min-w-48"><h1 className="text-xl">{meta.title}</h1><p className="text-sm text-ink-500 mt-1">{meta.sub}</p></div>
        <label className="text-xs text-ink-500">Phạm vi shop<select aria-label="Phạm vi shop" className="input mt-1 max-w-72" value={shopId} onChange={e => setShopId(e.target.value)}>{session.shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <button className="btn-secondary" aria-label="Tải lại dữ liệu" onClick={refresh} disabled={loading}><RefreshCw size={16} className={loading ? 'animate-spin' : ''}/></button>
      </header>
      <main className="p-5 lg:p-8 space-y-6">
        {dataError && <div className="bg-rose-50 text-rose-700 p-4 rounded-xl" role="alert">{dataError}</div>}
        {!data ? <p role="status">{loading ? 'Đang tải dữ liệu…' : 'Chưa có dữ liệu để hiển thị.'}</p> : <>
          <div className="flex flex-wrap gap-2 text-xs"><span className="badge bg-white">{data.shop.channel}</span><span className="badge bg-white">{data.shop.warehouseId}</span><span className={`badge ${data.settings.frozen ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>{data.settings.frozen ? 'Nguồn đang freeze' : 'Inventory Lite đang hoạt động'}</span></div>
          {(page === 'orders' || page === 'allocation') && <OrdersView data={data} search={search} setSearch={setSearch} allocation={page === 'allocation'} onOpen={setSelected} onImport={() => changePage('imports')}/>}
          {page === 'imports' && <ImportsView key={shopId} data={data} user={session.user} refresh={refresh}/>}
          {page === 'cases' && <CasesView data={data} user={session.user} run={run} onOpen={setSelected}/>}
          {page === 'catalog' && <CatalogView data={data} user={session.user} run={run} onImport={() => changePage('imports')}/>}
          {page === 'reports' && <ReportsView key={shopId} shopId={shopId}/>}
          {page === 'settings' && <SettingsView data={data} user={session.user} run={run}/>}
          {order && <OrderDetail key={order.id} order={order} data={data} user={session.user} run={run} onClose={() => setSelected('')}/>}
        </>}
      </main>
    </div>
  </div>;
}
export default function App() { return <ErrorBoundary><ToastProvider><AppInner/></ToastProvider></ErrorBoundary>; }
