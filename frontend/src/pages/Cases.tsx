import { useState, type FormEvent } from 'react';
import { api, date, localInput, scoped, utcInput } from '@/lib/api';
import { Badge, Dialog, Table, type Run } from '@/components/Shared';
import type { Case, User, Workspace } from '@/types';
export function CasesView({ data, user, run, onOpen }: { data: Workspace; user: User; run: Run; onOpen: (id: string) => void }) {
  const [selected, setSelected] = useState(''); const [filter, setFilter] = useState('open');
  const item = data.cases.find(c => c.id === selected);
  const filtered = data.cases.filter(c => filter === 'all' || c.status !== 'Closed');
  return <>
    <div className="flex flex-wrap gap-3 items-center"><p className="text-sm text-ink-500 flex-1">Gửi ticket giữ trạng thái WaitingExternal. Chỉ đóng khi đã duyệt và có kết quả được xác minh.</p><select aria-label="Lọc hồ sơ" className="input w-auto" value={filter} onChange={e => setFilter(e.target.value)}><option value="open">Chưa đóng</option><option value="all">Tất cả hồ sơ</option></select></div>
    <Table headers={['Hồ sơ / lý do', 'Tham chiếu', 'Người xử lý', 'Hạn', 'Trạng thái']} empty={!filtered.length}>{filtered.map(c => <tr key={c.id}><td className="p-4 max-w-sm"><button className="text-brand-700 text-left font-medium" onClick={() => setSelected(c.id)}>{c.reason}</button><p className="text-xs text-ink-400 mt-1">{c.id.slice(0, 12)}</p></td><td className="p-4 text-xs">{c.orderId ? <button className="text-brand-700 underline" onClick={() => onOpen(c.orderId)}>Mở đơn liên quan</button> : `Batch ${c.batchId.slice(0, 10)}`}</td><td className="p-4">{c.owner}</td><td className="p-4 text-xs whitespace-nowrap">{date(c.dueAt)}</td><td className="p-4"><Badge>{c.status}</Badge></td></tr>)}</Table>
    {item && <CaseDetail key={item.id} item={item} data={data} user={user} run={run} onClose={() => setSelected('')}/>}
  </>;
}
function CaseDetail({ item, data, user, run, onClose }: { item: Case; data: Workspace; user: User; run: Run; onClose: () => void }) {
  const [action, setAction] = useState('ASSIGN'); const [owner, setOwner] = useState(item.owner);
  const [dueAt, setDueAt] = useState(localInput(new Date(item.dueAt))); const [evidence, setEvidence] = useState(item.evidence);
  const [proposedAction, setProposedAction] = useState(item.proposedAction); const [verifiedOutcome, setVerifiedOutcome] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); try { await run(() => api(scoped(`/cases/${item.id}/actions`, data.shop.id), { requestId: crypto.randomUUID(), expectedVersion: item.version, action, owner, dueAt: utcInput(dueAt), evidence, proposedAction, verifiedOutcome })); } finally { setBusy(false); } }
  return <Dialog title={`Hồ sơ ${item.id.slice(0, 12)}`} onClose={onClose}>
    <p>{item.reason}</p><div className="flex gap-2"><Badge>{item.status}</Badge><Badge>v{item.version}</Badge></div>
    <dl className="grid sm:grid-cols-2 gap-4 text-sm"><div><dt className="text-ink-500">Người xử lý / hạn</dt><dd>{item.owner} · {date(item.dueAt)}</dd></div><div><dt className="text-ink-500">Người duyệt</dt><dd>{item.approvedBy || 'Chưa có'}</dd></div><div><dt className="text-ink-500">Đề xuất</dt><dd>{item.proposedAction || 'Chưa có'}</dd></div><div><dt className="text-ink-500">Kết quả đã xác minh</dt><dd>{item.verifiedOutcome || 'Chưa có'}</dd></div></dl>
    {user.role !== 'viewer' && item.status !== 'Closed' && <form onSubmit={submit} className="card p-4 space-y-4"><label className="block text-sm">Thao tác<select className="input mt-1" value={action} onChange={e => setAction(e.target.value)}><option value="ASSIGN">Nhận / phân công xử lý</option><option value="WAIT_EXTERNAL">Đang chờ phản hồi ngoài</option><option value="PROPOSE">Gửi đề xuất phê duyệt</option>{['admin', 'checker'].includes(user.role) && <option value="APPROVE">Phê duyệt</option>}<option value="CLOSE">Xác minh và đóng hồ sơ</option></select></label>
      {action === 'ASSIGN' && <div className="grid sm:grid-cols-2 gap-3"><label className="text-sm">Owner<select className="input mt-1" value={owner} onChange={e => setOwner(e.target.value)}>{data.users.filter(u => u.role !== 'viewer').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label><label className="text-sm">Hạn xử lý<input type="datetime-local" required className="input mt-1" value={dueAt} onChange={e => setDueAt(e.target.value)}/></label></div>}
      <label className="block text-sm">Chứng cứ<textarea className="input mt-1" value={evidence} onChange={e => setEvidence(e.target.value)} required={['WAIT_EXTERNAL', 'PROPOSE', 'CLOSE'].includes(action)}/></label>
      {action === 'PROPOSE' && <label className="block text-sm">Đề xuất<textarea required className="input mt-1" value={proposedAction} onChange={e => setProposedAction(e.target.value)}/></label>}
      {action === 'CLOSE' && <label className="block text-sm">Kết quả đã xác minh<textarea required className="input mt-1" value={verifiedOutcome} onChange={e => setVerifiedOutcome(e.target.value)}/></label>}
      <button className="btn-primary" disabled={busy}>Ghi nhận</button></form>}
    <h3>Lịch sử hồ sơ</h3>{data.events.filter(e => e.aggregateId === item.id).map(e => <p className="text-sm border-l-2 border-brand-200 pl-3" key={e.id}>{date(e.recordedAt)} · {e.type} · {e.actor}<span className="block text-xs text-ink-500 mt-1">{e.evidence}</span></p>)}
  </Dialog>;
}
