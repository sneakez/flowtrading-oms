import { useState, type FormEvent } from 'react';
import { Search, ChevronRight, FileInput } from 'lucide-react';
import { api, date, download, localInput, money, scoped, utcInput } from '@/lib/api';
import { Badge, Dialog, Stats, Table, type Run } from '@/components/Shared';
import type { Order, User, Workspace } from '@/types';

const statusNames: Record<string, string> = { Ready: 'Sẵn sàng', Reserved: 'Đã giữ tồn', Released: 'Đã phát lệnh kho', AllocationHold: 'Chờ phân bổ', PaymentHold: 'Chờ thanh toán', InTransit: 'Đang giao', Delivered: 'Khách đã nhận', Cancelled: 'Đã hủy', ReturnExpected: 'Chờ hàng quay về', Returned: 'Đã cất hàng hoàn', Unknown: 'Chưa rõ' };
export function OrdersView({ data, search, setSearch, allocation, onOpen, onImport }: { data: Workspace; search: string; setSearch: (s: string) => void; allocation: boolean; onOpen: (id: string) => void; onImport: () => void }) {
  const [status, setStatus] = useState('');
  const filtered = data.orders.filter(o => (!allocation || ['Ready', 'AllocationHold', 'PaymentHold', 'Reserved'].includes(o.status)) && (!status || o.status === status) && (!search || [o.sourceOrderId, ...o.lines.map(l => l.skuId)].some(s => s.toLowerCase().includes(search.toLowerCase()))));
  const pending = data.batches.reduce((n, b) => n + b.pending, 0);
  return <>
    <Stats items={[{ label: 'Đơn trong shop', value: data.orders.length }, { label: 'Chờ phân bổ', value: data.orders.filter(o => o.status === 'AllocationHold').length }, { label: 'Dòng nhập đang chờ', value: pending }, { label: 'Hồ sơ chưa đóng', value: data.cases.filter(c => c.status !== 'Closed').length }]}/>
    {allocation && <div className="card p-4 text-sm text-ink-600">Thiếu mapping được giữ tại batch nhập, chưa tạo đơn hoặc reservation. Vào <button className="text-brand-700 underline" onClick={onImport}>Nhập dữ liệu</button> để xem dòng lỗi, sửa mapping và nhập lại có tham chiếu batch gốc.</div>}
    <div className="flex flex-wrap items-center gap-3"><div className="relative flex-1 min-w-52"><Search size={17} className="absolute left-3 top-3 text-ink-400"/><input aria-label="Tìm đơn hoặc SKU" className="input pl-10" placeholder="Tìm mã đơn nguồn hoặc SKU…" value={search} onChange={e => setSearch(e.target.value)}/></div><select className="input w-auto" aria-label="Lọc trạng thái" value={status} onChange={e => setStatus(e.target.value)}><option value="">Tất cả trạng thái</option>{Object.entries(statusNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><button className="btn-primary" onClick={onImport}><FileInput size={16}/>Nhập / tạo đơn</button></div>
    <Table headers={['Đơn nguồn', 'Thời điểm đặt', 'Xử lý', 'Kiện', 'Giữ tồn', 'Giá trị dòng', '']} empty={!filtered.length}>{filtered.map(o => <tr key={o.id} className="hover:bg-ink-50"><td className="p-4"><button className="font-medium text-brand-700" onClick={() => onOpen(o.id)}>{o.sourceOrderId}</button><p className="text-xs text-ink-400 mt-1">rev {o.sourceRevision} · v{o.version}</p></td><td className="p-4 whitespace-nowrap">{date(o.orderAt)}</td><td className="p-4"><Badge>{statusNames[o.status] || o.status}</Badge>{o.cancelPending && <p className="text-xs text-amber-700 mt-2">Hủy đang chờ · {o.holdAcknowledged ? 'Kho đã ACK' : 'Chưa có ACK kho'}</p>}</td><td className="p-4 text-xs">{o.packageState}</td><td className="p-4 text-xs">{o.reservationState}</td><td className="p-4 whitespace-nowrap">{money(o.lines.reduce((n, l) => n + l.netMinor, 0))}</td><td className="p-4"><button aria-label={`Chi tiết ${o.sourceOrderId}`} onClick={() => onOpen(o.id)}><ChevronRight size={18}/></button></td></tr>)}</Table>
  </>;
}
const actionLabels: Record<string, string> = {
  RESERVE: 'Giữ tồn toàn bộ đơn', RELEASE_FULFILLMENT: 'Phát lệnh kho', REQUEST_CANCEL: 'Mở yêu cầu hủy', SOURCE_EVENT: 'Ghi nhận trạng thái nguồn',
  PAYMENT_RESULT: 'Ghi nhận kết quả thanh toán / hoàn tiền', HOLD_ACK: 'Ghi nhận kho ACK giữ kiện', PACKED: 'Ghi nhận đã đóng kiện', HANDED_OVER: 'Ghi nhận tài xế nhận kiện',
  DELIVERED: 'Ghi nhận khách nhận hàng', DELIVERY_FAILED: 'Ghi nhận giao thất bại', RETURN_RECEIVED: 'Ghi nhận kho nhận hàng quay về', QC_PASSED: 'Ghi nhận QC đạt', PUT_AWAY: 'Ghi nhận đã cất hàng hoàn', EXPIRE_RESERVATION: 'Giải phóng giữ tồn đã hết hạn',
};
export function OrderDetail({ order: o, data, user, run, onClose }: { order: Order; data: Workspace; user: User; run: Run; onClose: () => void }) {
  const [action, setAction] = useState('RESERVE'); const [evidence, setEvidence] = useState(''); const [reason, setReason] = useState('');
  const [occurredAt, setOccurredAt] = useState(localInput()); const [revision, setRevision] = useState(o.sourceRevision + 1);
  const [sourceState, setSourceState] = useState(''); const [paymentState, setPaymentState] = useState('Unpaid'); const [prepay, setPrepay] = useState(false); const [busy, setBusy] = useState(false);
  const canWrite = user.role !== 'viewer' && !data.settings.frozen;
  const warehouseActions = new Set(['PACKED', 'HANDED_OVER', 'HOLD_ACK']);
  const availableActions = Object.entries(actionLabels).filter(([key]) => !o.warehouseLocations || !warehouseActions.has(key));
  const selectedAction = availableActions.some(([key]) => key === action) ? action : availableActions[0][0];
  async function warehouse(action: 'dispatch' | 'sync') {
    setBusy(true);
    try {
      await run(() => api(scoped(`/orders/${o.id}/warehouse/${action}`, data.shop.id), {}),
        action === 'dispatch' ? 'WMS đã xác nhận lệnh.' : 'Đã kiểm tra trạng thái WMS.');
    } finally { setBusy(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const body = { requestId: crypto.randomUUID(), expectedVersion: o.version, action: selectedAction, evidence, reason, occurredAt: utcInput(occurredAt), sourceRevision: revision, sourceState, paymentState, prepay };
    try { await run(() => api(scoped(`/orders/${o.id}/actions`, data.shop.id), body)); } finally { setBusy(false); }
  }
  const events = data.events.filter(e => e.aggregateId === o.id);
  return <Dialog title={`Đơn ${o.sourceOrderId}`} onClose={onClose}>
    <div className="grid sm:grid-cols-3 gap-3 text-sm"><div className="card p-4"><p className="text-ink-500 text-xs mb-2">Nguồn / xử lý</p><strong>{o.sourceState}</strong><p className="mt-1">{statusNames[o.status] || o.status}</p></div><div className="card p-4"><p className="text-ink-500 text-xs mb-2">Kiện / tiền</p><strong>{o.packageState}</strong><p className="mt-1">{o.paymentState}</p></div><div className="card p-4"><p className="text-ink-500 text-xs mb-2">Reservation / hạn lệnh</p><strong>{o.reservationState}</strong><p className="mt-1">{date(o.deadlineAt)}</p></div></div>
    {o.holdReason && <p className="bg-amber-50 p-3 text-amber-800 rounded-lg">{o.holdReason}</p>}
    {o.cancelPending && <p className="bg-amber-50 p-3 text-sm text-amber-800 rounded-lg">Yêu cầu hủy đang chờ kết quả nguồn. {o.holdAcknowledged ? 'Kho đã ACK giữ kiện.' : 'Kho chưa ACK: kiện vẫn có nguy cơ tiếp tục được bàn giao.'}</p>}
    <Table headers={['Dòng nguồn', 'SKU snapshot', 'Mapping', 'SL', 'Thành tiền']}>{o.lines.map(l => <tr key={l.sourceLineId}><td className="p-3">{l.sourceLineId}</td><td className="p-3">{l.skuId}</td><td className="p-3">v{l.mappingVersion}</td><td className="p-3">{l.qty} {l.uom}</td><td className="p-3">{money(l.netMinor)}</td></tr>)}</Table>
    {o.releaseId && <div className="flex flex-wrap items-center gap-3"><button className="btn-secondary" onClick={() => run(() => download(scoped(`/orders/${o.id}/release.csv`, data.shop.id), `release-${o.releaseId}.csv`), 'Đã xuất lệnh kho với ID ổn định.')}>Xuất lại lệnh kho CSV</button><span className="text-xs text-ink-500 break-all">{o.releaseId} · v{o.releaseVersion}</span></div>}
    {canWrite && data.warehouseIntegrationEnabled && o.releaseId && <div className="flex flex-wrap gap-2">
      {['admin', 'ops'].includes(user.role) && o.packageState === 'RELEASED' && !o.cancelPending &&
        <button className="btn-secondary" disabled={busy} onClick={() => warehouse('dispatch')}>{o.warehouseLocations ? 'Gửi lại cùng mã lệnh WMS' : 'Gửi lệnh sang WMS'}</button>}
      {o.warehouseLocations &&
        <button className="btn-secondary" disabled={busy} onClick={() => warehouse('sync')}>Đồng bộ trạng thái WMS</button>}
    </div>}
    {canWrite && <form className="card p-4 space-y-4" onSubmit={submit}>
      <h3>Thao tác điều phối / ghi nhận kết quả nguồn</h3><p className="text-xs text-ink-500">Kết quả vật lý phải có chứng cứ từ kho. Hoàn tiền không tự cộng tồn.</p>
      <label className="block text-sm">Thao tác<select className="input mt-1" value={selectedAction} onChange={e => setAction(e.target.value)}>{availableActions.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {action === 'REQUEST_CANCEL' && <label className="block text-sm">Lý do yêu cầu hủy<input className="input mt-1" required value={reason} onChange={e => setReason(e.target.value)}/></label>}
      {action === 'RESERVE' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prepay} onChange={e => setPrepay(e.target.checked)}/>Đơn prepay: giữ tối đa 30 phút, xác minh trước khi giải phóng</label>}
      {action === 'SOURCE_EVENT' && <div className="grid sm:grid-cols-2 gap-3"><label className="text-sm">Revision nguồn<input className="input mt-1" type="number" min="1" required value={revision} onChange={e => setRevision(Number(e.target.value))}/></label><label className="text-sm">Trạng thái raw theo kênh<input className="input mt-1" required value={sourceState} onChange={e => setSourceState(e.target.value)} placeholder={data.shop.channel === 'SHOPEE' ? 'READY_TO_SHIP / CANCELLED' : data.shop.channel === 'TIKTOK' ? 'AWAITING_SHIPMENT / CANCELLED' : 'PLACED / CANCELLED'}/></label></div>}
      {action === 'PAYMENT_RESULT' && <label className="block text-sm">Kết quả nguồn<select className="input mt-1" value={paymentState} onChange={e => setPaymentState(e.target.value)}>{['Unpaid', 'Paid', 'Refunded'].map(s => <option key={s}>{s}</option>)}</select></label>}
      <div className="grid sm:grid-cols-2 gap-3"><label className="text-sm">Thời điểm nghiệp vụ<input className="input mt-1" type="datetime-local" required value={occurredAt} onChange={e => setOccurredAt(e.target.value)}/></label><label className="text-sm">Chứng cứ / mã tham chiếu<input className="input mt-1" value={evidence} onChange={e => setEvidence(e.target.value)} required={!['RESERVE', 'RELEASE_FULFILLMENT', 'REQUEST_CANCEL'].includes(action)} placeholder="Mã chứng từ, biên bản hoặc ticket"/></label></div>
      <button className="btn-primary" disabled={busy}>{busy ? 'Đang ghi nhận…' : 'Ghi nhận'}</button>
    </form>}
    <div><h3 className="mb-3">Timeline · v{o.version}</h3><div className="space-y-3">{events.map(e => <div key={e.id} className="border-l-2 border-brand-200 pl-4 text-sm"><div className="flex flex-wrap gap-2"><strong>{actionLabels[e.type] || e.type}</strong><Badge>{e.decision}</Badge></div><p className="text-xs text-ink-500 mt-1">Nghiệp vụ {date(e.occurredAt)} · Ghi nhận {date(e.recordedAt)} · {e.actor}</p>{e.evidence && <p className="mt-1 break-words">{e.evidence}</p>}</div>)}</div></div>
  </Dialog>;
}
