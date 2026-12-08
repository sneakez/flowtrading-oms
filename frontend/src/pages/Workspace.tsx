import { useState, type FormEvent } from 'react';
import { api, date, download, localInput, money, scoped, utcInput } from '@/lib/api';
import { Badge, Stats, Table, type Run } from '@/components/Shared';
import { useToast } from '@/components/ui/Toast';
import type { Report, User, Workspace } from '@/types';

export function CatalogView({ data, user, run, onImport }: { data: Workspace; user: User; run: Run; onImport: () => void }) {
  const [evidence, setEvidence] = useState(''); const [busy, setBusy] = useState(false);
  async function verify(e: FormEvent) { e.preventDefault(); setBusy(true); try { await run(() => api(scoped('/stock/verify', data.shop.id), { requestId: crypto.randomUUID(), expectedVersion: 0, action: 'VERIFY', evidence, occurredAt: new Date().toISOString() }), 'Đã ghi nhận kiểm kê xác nhận số lượng không thay đổi.'); } finally { setBusy(false); } }
  return <>
    <div className="flex flex-wrap gap-3 items-center"><p className="text-sm text-ink-500 flex-1">Catalog dùng chung pháp nhân; mapping theo shop. Tồn thuộc một kho, dùng chung giữa các shop cùng kho.</p><button className="btn-primary" onClick={onImport}>Nhập SKU / mapping / tồn đầu</button></div>
    <h2>Inventory Lite · ATP = max(0, tồn bán được − giữ chỗ − buffer)</h2>
    <Table headers={['SKU', 'Bán được', 'Chưa bán được', 'Giữ chỗ', 'Buffer', 'ATP', 'Snapshot']} empty={!data.stocks.length}>{data.stocks.map(s => <tr key={s.skuId}><td className="p-4 font-medium">{s.skuId}</td><td className="p-4">{s.sellablePhysical}</td><td className="p-4">{s.nonSellablePhysical}</td><td className="p-4">{s.reserved}</td><td className="p-4">{s.buffer}</td><td className="p-4 font-semibold text-brand-700">{s.atp}</td><td className="p-4 text-xs">{date(s.snapshotAt)}<p className="mt-1 text-amber-700">{Date.now() - new Date(s.snapshotAt).getTime() > 86400000 ? 'Quá 24h · giữ phân bổ' : 'Trong ngưỡng 24h'}</p></td></tr>)}</Table>
    {['admin', 'checker'].includes(user.role) && <form onSubmit={verify} className="card p-4 space-y-3"><h3>Xác minh tồn hiện tại</h3><p className="text-xs text-ink-500">Chỉ dùng khi đã đối chiếu thực tế và số lượng không đổi. Nếu lệch tồn, giữ nguồn và mở xử lý ngoài prototype; không dùng thao tác này để che chênh lệch.</p><label className="block text-sm">Mã biên bản / chứng cứ kiểm kê<input className="input mt-1" required value={evidence} onChange={e => setEvidence(e.target.value)}/></label><button className="btn-secondary" disabled={busy || data.settings.frozen}>Xác nhận số lượng không đổi</button></form>}
    <h2>Catalog tối thiểu</h2><Table headers={['SKU', 'Tên', 'Đơn vị', 'Yêu cầu serial']} empty={!data.skus.length}>{data.skus.map(s => <tr key={s.skuId}><td className="p-3">{s.skuId}</td><td className="p-3">{s.name}</td><td className="p-3">{s.uom}</td><td className="p-3">{s.serialRequired ? 'Có (kho kiểm tra)' : 'Không'}</td></tr>)}</Table>
    <h2>Mapping theo shop · giữ snapshot phiên bản trên đơn</h2><Table headers={['Listing', 'Variant', 'SKU', 'Phiên bản', 'Hiệu lực']} empty={!data.mappings.length}>{data.mappings.map(m => <tr key={`${m.listingId}:${m.variantId}:${m.mappingVersion}`}><td className="p-3">{m.listingId}</td><td className="p-3">{m.variantId}</td><td className="p-3">{m.skuId}</td><td className="p-3">{m.mappingVersion}</td><td className="p-3 text-xs">{date(m.effectiveAt)}</td></tr>)}</Table>
    <h2>Sổ tác động tồn của shop</h2><Table headers={['Thời điểm', 'SKU', 'Tác động', 'Số lượng', 'Tham chiếu']} empty={!data.stockEntries.length}>{[...data.stockEntries].reverse().map(e => <tr key={e.id}><td className="p-3 text-xs">{date(e.at)}</td><td className="p-3">{e.skuId}</td><td className="p-3">{e.action}</td><td className="p-3">{e.qty}</td><td className="p-3 font-mono text-xs">{e.reference.slice(0, 14)}</td></tr>)}</Table>
  </>;
}

export function ReportsView({ shopId }: { shopId: string }) {
  const toast = useToast(); const [from, setFrom] = useState(localInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [to, setTo] = useState(localInput(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)));
  const [status, setStatus] = useState(''); const [report, setReport] = useState<Report | null>(null); const [busy, setBusy] = useState(false);
  const query = () => new URLSearchParams({ from: utcInput(from), to: utcInput(to), status }).toString();
  async function load(e: FormEvent) { e.preventDefault(); setBusy(true); setReport(null); try { setReport(await api<Report>(scoped('/reports?' + query(), shopId))); } catch (e) { toast(e instanceof Error ? e.message : 'Không tải được báo cáo.', 'error'); } finally { setBusy(false); } }
  async function exportReport(format = 'csv') {
    if (!report) return;
    try { await download(scoped('/reports/export?' + new URLSearchParams({ from: report.from, to: report.to, status: report.statusFilter, format }), shopId), `oms-report.${format}`); }
    catch (e) { toast(e instanceof Error ? e.message : 'Xuất thất bại.', 'error'); }
  }
  return <>
    <form className="card p-5 flex flex-wrap items-end gap-3" onSubmit={load}><label className="text-sm">Từ (bao gồm)<input type="datetime-local" className="input mt-1" required value={from} onChange={e => { setFrom(e.target.value); setReport(null); }}/></label><label className="text-sm">Đến (không bao gồm)<input type="datetime-local" className="input mt-1" required value={to} onChange={e => { setTo(e.target.value); setReport(null); }}/></label><label className="text-sm">Xử lý<select className="input mt-1" value={status} onChange={e => { setStatus(e.target.value); setReport(null); }}><option value="">Tất cả</option>{['Ready', 'Reserved', 'Released', 'AllocationHold', 'PaymentHold', 'InTransit', 'Delivered', 'Cancelled', 'ReturnExpected', 'Returned'].map(s => <option key={s}>{s}</option>)}</select></label><button className="btn-primary" disabled={busy}>Xem kết quả</button></form>
    {!report ? <p className="text-sm text-ink-500">Chọn kỳ để xem kết quả theo thời điểm đặt đơn. Các mốc nhập trên màn hình dùng giờ máy; kết quả hiển thị theo Asia/Ho_Chi_Minh.</p> : <>
      <Stats items={[{ label: 'Đơn (grain: order)', value: report.orderCount }, { label: 'Giá trị thuần dòng đơn · không phải tiền đã thu', value: money(report.netMinor) }, { label: 'Đơn Unknown', value: report.unknownCount }, { label: 'Batch còn dòng lỗi/chờ', value: report.unresolvedBatchCount }]}/>
      <div className="card p-4 space-y-2 text-sm"><p>{report.coverage === 'MissingSource' ? 'Thiếu nguồn: chưa có batch đơn đã commit.' : 'Chỉ bao phủ dữ liệu đã nhập. Chưa xác nhận đầy đủ dữ liệu từ sàn.'}</p><p className="text-xs text-ink-500">{report.timezone} · snapshot {date(report.snapshotAt)} · định nghĩa {report.definitionVersion}</p><p className="text-xs text-ink-500">UnknownCount đếm đơn đã tạo. Trạng thái nguồn chưa map được giữ ở batch pending và chưa nằm trong tổng đơn.</p><div className="flex flex-wrap gap-3"><button className="btn-secondary" onClick={() => exportReport()}>Xuất CSV</button><button className="btn-secondary" onClick={() => exportReport('xlsx')}>Xuất Excel</button></div></div>
      <Table headers={['Đơn nguồn', 'Ngày đặt', 'Xử lý', 'Kiện', 'Tiền', 'Giá trị']} empty={!report.orders.length}>{report.orders.map(o => <tr key={o.id}><td className="p-3">{o.sourceOrderId}</td><td className="p-3 text-xs">{date(o.orderAt)}</td><td className="p-3">{o.status}</td><td className="p-3 text-xs">{o.packageState}</td><td className="p-3">{o.paymentState}</td><td className="p-3">{money(o.lines.reduce((n, l) => n + l.netMinor, 0))}</td></tr>)}</Table>
    </>}
  </>;
}

export function SettingsView({ data, user, run }: { data: Workspace; user: User; run: Run }) {
  const [checkpoint, setCheckpoint] = useState(''); const [busy, setBusy] = useState(false); const c = data.settings;
  async function action(value: string) { setBusy(true); try { await run(() => api(scoped('/settings/actions', data.shop.id), { requestId: crypto.randomUUID(), expectedVersion: c.version, action: value, checkpoint })); } finally { setBusy(false); } }
  return <>
    <div className="card p-5 space-y-4"><h2>Nguồn dữ liệu và quyền ghi</h2><dl className="grid sm:grid-cols-3 gap-5 text-sm"><div><dt className="text-ink-500 mb-1">Chế độ</dt><dd>Local · SQLite</dd></div><div><dt className="text-ink-500 mb-1">Inventory Authority</dt><dd>{c.authority}</dd></div><div><dt className="text-ink-500 mb-1">Trạng thái</dt><dd><Badge>{c.frozen ? 'Frozen' : 'Active'} · v{c.version}</Badge></dd></div></dl>
      <p className="text-sm text-ink-500">Freeze áp dụng toàn bộ dữ liệu local. Đối chiếu reservation cần người kiểm tra khác người freeze. Connected đang ở backlog; không có chuyển nguồn giả lập.</p>
      {['admin', 'checker'].includes(user.role) && <><label className="block text-sm">Chứng cứ đối chiếu / checkpoint<input className="input mt-1" value={checkpoint} onChange={e => setCheckpoint(e.target.value)} placeholder="Biên bản đối chiếu ID, mapping và reservation đang mở"/></label><div className="flex flex-wrap gap-3">{user.role === 'admin' && <button className="btn-secondary" disabled={busy || c.frozen} onClick={() => action('FREEZE')}>Freeze nguồn</button>}<button className="btn-secondary" disabled={busy || !c.frozen || c.proposedBy === user.id || !checkpoint.trim()} onClick={() => action('RECONCILE')}>Đối chiếu và lưu checkpoint</button>{user.role === 'admin' && <button className="btn-primary" disabled={busy || !c.frozen || !c.checkpoint} onClick={() => action('UNFREEZE')}>Mở lại local</button>}</div></>}
      {c.checkpoint && <p className="text-sm">Checkpoint: {c.checkpoint}</p>}
    </div>
    <h2>Sự kiện cục bộ / lệnh chờ xuất</h2><Table headers={['Thời điểm', 'Loại', 'Trạng thái', 'Mã tương quan']} empty={!data.outbox.length}>{[...data.outbox].reverse().map(e => <tr key={e.id}><td className="p-3 text-xs">{date(e.createdAt)}</td><td className="p-3">{e.type}</td><td className="p-3"><Badge>{e.status}</Badge></td><td className="p-3 font-mono text-xs">{e.correlationId.slice(0, 14)}</td></tr>)}</Table>
    <h2>Nhật ký trong phạm vi shop</h2><Table headers={['Ghi nhận', 'Nghiệp vụ', 'Actor / nguồn', 'Quyết định', 'Phiên bản']} empty={!data.events.length}>{data.events.map(e => <tr key={e.id}><td className="p-3 text-xs whitespace-nowrap">{date(e.recordedAt)}</td><td className="p-3">{e.type}<p className="text-xs text-ink-400 mt-1 font-mono">{e.aggregateId.slice(0, 14)}</p></td><td className="p-3 text-xs">{e.actor}<p>{e.source}</p></td><td className="p-3"><Badge>{e.decision}</Badge></td><td className="p-3">{e.version}</td></tr>)}</Table>
  </>;
}
