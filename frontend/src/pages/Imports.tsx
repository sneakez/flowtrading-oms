import { useState, type FormEvent } from 'react';
import { Download, Eye, Upload, Plus, Trash2 } from 'lucide-react';
import { api, date, download, localInput, scoped, utcInput } from '@/lib/api';
import { Badge, Stats, Table } from '@/components/Shared';
import { useToast } from '@/components/ui/Toast';
import type { Batch, User, Workspace } from '@/types';

const kinds: Record<string, string> = { orders: 'Đơn hàng', sku: 'Catalog SKU', mapping: 'Ánh xạ SKU theo kênh', opening_stock: 'Tồn đầu kỳ (khởi tạo một lần)' };
const headers = 'legalEntityId,channel,shopId,sourceOrderId,sourceLineId,sourceRevision,sourceState,listingId,variantId,qty,netMinor,currency,orderAt';
const csvCell = (v: string | number) => '"' + String(v).replace(/"/g, '""') + '"';
export function ImportsView({ data, user, refresh }: { data: Workspace; user: User; refresh: () => Promise<void> }) {
  const toast = useToast(); const [kind, setKind] = useState('orders'); const [mode, setMode] = useState('CSV');
  const [csv, setCsv] = useState(''); const [filename, setFilename] = useState('nhap-tay.csv');
  const [periodFrom, setPeriodFrom] = useState(localInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [periodTo, setPeriodTo] = useState(localInput(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)));
  const [originalBatchId, setOriginalBatchId] = useState(''); const [batch, setBatch] = useState<Batch | null>(null); const [busy, setBusy] = useState(false);
  const [sourceOrderId, setSourceOrderId] = useState(''); const [revision, setRevision] = useState(1);
  const [orderAt, setOrderAt] = useState(localInput());
  const defaultState = data.shop.channel === 'TIKTOK' ? 'AWAITING_SHIPMENT' : data.shop.channel === 'SHOPEE' ? 'READY_TO_SHIP' : 'PLACED';
  const [sourceState, setSourceState] = useState(defaultState);
  const [lines, setLines] = useState([{ id: crypto.randomUUID(), listingId: '', variantId: '', qty: '1', netMinor: '0' }]);
  const canWrite = user.role !== 'viewer' && !data.settings.frozen;
  const counts = batch ? batch.rows.reduce((a, r) => ({ ...a, [r.classification]: (a[r.classification] || 0) + 1 }), {} as Record<string, number>) : {};
  async function task(work: () => Promise<void>) { setBusy(true); try { await work(); } catch (e) { toast(e instanceof Error ? e.message : 'Nhập thất bại.', 'error'); } finally { setBusy(false); } }
  async function preview(e: FormEvent) {
    e.preventDefault();
    await task(async () => {
      const body = mode === 'Manual' && kind === 'orders' ? headers + '\r\n' + lines.map((l, i) => [data.shop.legalEntityId, data.shop.channel, data.shop.id, sourceOrderId, String(i + 1), revision, sourceState, l.listingId, l.variantId, l.qty, l.netMinor, 'VND', utcInput(orderAt)].map(csvCell).join(',')).join('\r\n') : csv;
      setBatch(await api<Batch>(scoped('/imports/preview', data.shop.id), { kind, csv: body, fileName: mode === 'Manual' ? 'don-nhap-tay.csv' : filename, periodFrom: utcInput(periodFrom), periodTo: utcInput(periodTo), originalBatchId, source: mode }));
      await refresh();
    });
  }
  function invalidate() { setBatch(null); }
  return <>
    <div className="card p-5 text-sm text-ink-600 leading-6">Khởi tạo theo thứ tự: <strong>SKU → mapping → tồn đầu → đơn hàng.</strong> CSV dùng mẫu nội bộ trong tài liệu. File xuất gốc từ sàn cần chuẩn hóa theo đúng kênh trước khi nhập. Tồn đầu chỉ nhập một lần, không dùng để ghi đè tồn đang vận hành.</div>
    <form onSubmit={preview} className="card p-5 space-y-4">
      <div className="flex flex-wrap gap-4"><label className="flex-1 min-w-48 text-sm">Loại dữ liệu<select className="input mt-1" value={kind} onChange={e => { setKind(e.target.value); setMode('CSV'); setCsv(''); invalidate(); }}>{Object.entries(kinds).filter(([k]) => user.role === 'admin' || k === 'orders').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {kind === 'orders' && <label className="text-sm">Cách nhập<select className="input mt-1" value={mode} onChange={e => { setMode(e.target.value); invalidate(); }}><option value="CSV">CSV chuẩn nội bộ</option><option value="Manual">Nhập tay đơn</option></select></label>}
        <button type="button" className="btn-secondary self-end" onClick={() => task(() => download(scoped(`/imports/template/${kind}`, data.shop.id), `${kind}.csv`))}><Download size={16}/>Tải header mẫu</button>
      </div>
      <div className="grid md:grid-cols-3 gap-3"><label className="text-sm">Kỳ nhập từ (bao gồm)<input type="datetime-local" className="input mt-1" required value={periodFrom} onChange={e => { setPeriodFrom(e.target.value); invalidate(); }}/></label><label className="text-sm">Đến (không bao gồm)<input type="datetime-local" className="input mt-1" required value={periodTo} onChange={e => { setPeriodTo(e.target.value); invalidate(); }}/></label><label className="text-sm">Batch gốc khi sửa / nhập lại<select className="input mt-1" value={originalBatchId} onChange={e => { setOriginalBatchId(e.target.value); invalidate(); }}><option value="">Lần nhập mới</option>{data.batches.filter(b => b.kind === kind).map(b => <option key={b.id} value={b.id}>{b.id.slice(0, 10)} · {b.fileName}</option>)}</select></label></div>
      {mode === 'CSV' ? <>
        <label className="block text-sm">Chọn file UTF-8 (.csv, tối đa 2 MB)<input className="input mt-1" type="file" accept=".csv,text/csv" disabled={!canWrite || busy} onChange={e => { const file = e.target.files?.[0]; if (file) void task(async () => { if (file.size > 2_000_000) throw new Error('CSV vượt 2 MB.'); setCsv(await file.text()); setFilename(file.name); invalidate(); }); }}/></label>
        <label className="block text-sm">Hoặc dán CSV<textarea className="input mt-1 font-mono text-xs" rows={7} value={csv} onChange={e => { setCsv(e.target.value); invalidate(); }} placeholder="Dán header và các dòng dữ liệu…"/></label>
      </> : <>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3"><label className="text-sm">Mã đơn nguồn<input className="input mt-1" required value={sourceOrderId} onChange={e => { setSourceOrderId(e.target.value); invalidate(); }}/></label><label className="text-sm">Revision<input type="number" min="1" className="input mt-1" required value={revision} onChange={e => { setRevision(Number(e.target.value)); invalidate(); }}/></label><label className="text-sm">Trạng thái nguồn<input className="input mt-1" required value={sourceState} onChange={e => { setSourceState(e.target.value); invalidate(); }}/></label><label className="text-sm">Thời điểm đặt<input type="datetime-local" className="input mt-1" required value={orderAt} onChange={e => { setOrderAt(e.target.value); invalidate(); }}/></label></div>
        {lines.map((l, i) => <div key={l.id} className="grid sm:grid-cols-5 gap-2 items-end">{(['listingId', 'variantId', 'qty', 'netMinor'] as const).map((k, j) => <label key={k} className="text-xs">{['Listing ID', 'Variant ID', 'Số lượng', 'Thành tiền dòng (VND)'][j]}<input className="input mt-1" required type={j >= 2 ? 'number' : 'text'} min={j === 2 ? '0.001' : '0'} step={j === 2 ? 'any' : '1'} value={l[k]} onChange={e => { setLines(lines.map((x, n) => n === i ? { ...x, [k]: e.target.value } : x)); invalidate(); }}/></label>)}<button type="button" className="btn-ghost" disabled={lines.length === 1} aria-label={`Xóa dòng ${i + 1}`} onClick={() => { setLines(lines.filter(x => x.id !== l.id)); invalidate(); }}><Trash2 size={16}/></button></div>)}
        <button type="button" className="btn-secondary" onClick={() => { setLines([...lines, { id: crypto.randomUUID(), listingId: '', variantId: '', qty: '1', netMinor: '0' }]); invalidate(); }}><Plus size={16}/>Thêm dòng đơn</button>
      </>}
      <button className="btn-primary" disabled={!canWrite || busy}><Eye size={16}/>{busy ? 'Đang xử lý…' : 'Preview dữ liệu'}</button>
    </form>
    {batch && <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1">Batch {batch.id.slice(0, 12)}</h2><button className="btn-secondary" onClick={() => task(() => download(scoped(`/imports/${batch.id}/errors`, data.shop.id), `errors-${batch.id}.csv`))}><Download size={16}/>Tải danh sách lỗi</button><button className="btn-primary" disabled={busy || !canWrite || !!batch.committedAt} onClick={() => task(async () => { const result = await api<Batch>(scoped(`/imports/${batch.id}/commit`, data.shop.id), {}); setBatch(result); await refresh(); toast('Đã commit. Dòng lỗi/chờ không có tác động nghiệp vụ.'); })}><Upload size={16}/>{batch.committedAt ? 'Đã commit' : 'Commit dòng hợp lệ'}</button></div>
      <Stats items={['accepted', 'duplicate', 'rejected', 'pending'].map(k => ({ label: k, value: counts[k] || 0 }))}/>
      <p className="text-xs text-ink-500 break-all">Tổng {batch.rows.length} dòng · SHA-256 {batch.checksum}</p>
      <Table headers={['Dòng CSV', 'Định danh', 'Phân loại', 'Lý do']} empty={!batch.rows.length}>{batch.rows.map(r => <tr key={r.rowNumber}><td className="p-3">{r.rowNumber}</td><td className="p-3">{r.data.sourceOrderId || r.data.skuId || r.data.listingId}</td><td className="p-3"><Badge>{r.classification}</Badge></td><td className="p-3 text-xs max-w-md">{r.reason || 'Hợp lệ tại lần kiểm tra này'}</td></tr>)}</Table>
    </section>}
    <section className="space-y-3"><h2>Lịch sử nhập</h2><Table headers={['Batch', 'Loại', 'File / nguồn', 'Thời điểm', 'A / D / R / P', 'Trạng thái']} empty={!data.batches.length}>{data.batches.map(b => <tr key={b.id}><td className="p-3"><button className="text-brand-700 font-medium" onClick={() => task(async () => setBatch(await api<Batch>(scoped(`/imports/${b.id}`, data.shop.id))))}>{b.id.slice(0, 12)}</button></td><td className="p-3 text-xs">{kinds[b.kind]}</td><td className="p-3">{b.fileName}<p className="text-xs text-ink-400">{b.source}{b.originalBatchId && ` · sửa từ ${b.originalBatchId.slice(0, 8)}`}</p></td><td className="p-3 whitespace-nowrap text-xs">{date(b.createdAt)}</td><td className="p-3">{b.accepted} / {b.duplicate} / {b.rejected} / {b.pending}</td><td className="p-3"><Badge>{b.committedAt ? 'Đã commit' : 'Preview'}</Badge></td></tr>)}</Table></section>
  </>;
}
