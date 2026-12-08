import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const root = resolve(import.meta.dirname, '..');
const backend = join(root, 'backend');
const apiDll = process.argv[2] ? resolve(process.argv[2]) : join(backend, 'bin/Debug/net10.0/NexusOms.Api.dll');
await mkdir(join(root, '.test-data'), { recursive: true });
const testDir = await mkdtemp(join(root, '.test-data', 'api-'));
const base = 'http://127.0.0.1:5081';
const cookies = {}; let child; let output = ''; let count = 0;
const now = new Date().toISOString();
const future = new Date(Date.now() + 86400000).toISOString();
const from = new Date(Date.now() - 86400000).toISOString();
async function start() {
  child = spawn('dotnet', [apiDll, '--urls', base, '--DataPath', join(testDir, 'test.db')], {
    cwd: backend, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DOTNET_ENVIRONMENT: 'Development', ASPNETCORE_ENVIRONMENT: 'Development' },
  });
  child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(output);
    try { if ((await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* wait for local process */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('API startup timeout: ' + output);
}
async function stop() { if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; } }
async function call(path, body, { user = 'admin', shop = 'SHOP-DEMO', status = 200, header = true, text = false } = {}) {
  const response = await fetch(base + '/api' + path + (path.includes('?') ? '&' : '?') + new URLSearchParams({ shopId: shop }), {
    method: body === undefined ? 'GET' : 'POST', headers: { ...(cookies[user] ? { Cookie: cookies[user] } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json', ...(header ? { 'X-Nexus-Request': '1' } : {}) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = text ? await response.text() : await response.json().catch(() => null);
  assert.equal(response.status, status, `${path}: ${JSON.stringify(payload)}`);
  return { payload, response };
}
const check = (label, condition = true) => { assert.ok(condition, label); count++; console.log(`PASS ${count}: ${label}`); };
async function login(user) { const r = await call('/login', { username: user, password: 'LocalOms!2026' }, { user }); cookies[user] = r.response.headers.get('set-cookie').split(';')[0]; }
async function workspace(user = 'admin', shop = 'SHOP-DEMO') { return (await call('/workspace', undefined, { user, shop })).payload; }
const headers = {
  sku: 'legalEntityId,skuId,name,uom,serialRequired',
  mapping: 'legalEntityId,channel,shopId,listingId,variantId,skuId,mappingVersion,effectiveAt',
  opening_stock: 'legalEntityId,warehouseId,locationId,skuId,sellablePhysical,nonSellablePhysical,reserved,buffer,snapshotAt',
  orders: 'legalEntityId,channel,shopId,sourceOrderId,sourceLineId,sourceRevision,sourceState,listingId,variantId,qty,netMinor,currency,orderAt',
};
async function preview(kind, lines, options = {}) {
  return (await call('/imports/preview', { kind, csv: headers[kind] + '\r\n' + lines.join('\r\n'), fileName: 'test.csv', periodFrom: from, periodTo: future, ...options.input }, options)).payload;
}
async function commit(batch, options) { return (await call(`/imports/${batch.id}/commit`, {}, options)).payload; }
async function importRows(kind, lines, options) { return commit(await preview(kind, lines, options), options); }
function line(id, sku = 'A', qty = 1, row = '1', state = 'AWAITING_SHIPMENT', shop = 'SHOP-DEMO', channel = 'TIKTOK') {
  return `LE-DEMO,${channel},${shop},${id},${row},1,${state},LIST-${sku},VAR-${sku},${qty},100000,VND,${now}`;
}
async function act(o, action, extra = {}, options = {}) { return (await call(`/orders/${o.id}/actions`, { requestId: crypto.randomUUID(), expectedVersion: o.version, action, evidence: 'TEST-EVIDENCE', occurredAt: now, ...extra }, options)).payload; }
try {
  await start();
  await call('/workspace', undefined, { status: 401, user: 'anonymous' }); check('API requires authenticated session');
  await call('/login', { username: 'admin', password: 'wrong' }, { status: 401 }); check('Invalid local password rejected');
  for (const user of ['admin', 'ops', 'checker', 'viewer', 'shopb']) await login(user);
  await call('/imports/preview', {}, { status: 403, header: false }); check('Mutation without CSRF header rejected');
  await call('/workspace', undefined, { user: 'shopb', status: 403 });
  await call('/reports/export?from=' + from + '&to=' + future, undefined, { user: 'shopb', status: 403 }); check('Cross-shop reads and export rejected by API');
  check('Operational data starts empty', (await workspace()).orders.length === 0);
  await call('/imports/preview', { kind: null }, { status: 400 }); check('Null request fields rejected');
  await importRows('sku', ['LE-DEMO,A,"Máy, thử nghiệm",EA,false', 'LE-DEMO,B,Sản phẩm B,EA,false']);
  await importRows('mapping', [`LE-DEMO,TIKTOK,SHOP-DEMO,LIST-A,VAR-A,A,1,${from}`, `LE-DEMO,TIKTOK,SHOP-DEMO,LIST-B,VAR-B,B,1,${from}`]);
  const stockLines = [`LE-DEMO,WH-DEMO,A01,A,1,0,0,0,${now}`, `LE-DEMO,WH-DEMO,A01,B,0,0,0,0,${now}`];
  await importRows('opening_stock', stockLines);
  check('RFC4180 quoted cells parsed', (await workspace()).skus[0].name === 'Máy, thử nghiệm');
  const replayStock = await importRows('opening_stock', stockLines);
  check('Opening snapshot replay is duplicate, never added twice', replayStock.rows.every(r => r.classification === 'duplicate') && (await workspace()).stocks[0].sellablePhysical === 1);
  await preview('sku', ['LE-DEMO,C,C,EA,false'], { user: 'ops', status: 403 }); check('Catalog writes restricted to admin');
  await preview('orders', [line('DENIED')], { user: 'viewer', status: 403 }); check('Viewer cannot import');
  const multiPending = await importRows('orders', [line('PENDING', 'A', 1, '1'), line('PENDING', 'MISSING', 1, '2')]);
  check('Missing mapping holds entire multiline order', multiPending.rows.every(r => r.classification === 'pending') && !(await workspace()).orders.some(o => o.sourceOrderId === 'PENDING'));
  check('Mapping hold has no reservation side effect', (await workspace()).stocks[0].reserved === 0);
  const malformed = await preview('orders', [line('BAD') + ',extra']); check('Column-count error preserved', malformed.rows[0].classification === 'rejected');
  const mixed = await importRows('orders', [line('GOOD'), line('BAD-QTY', 'A', 0), line('UNKNOWN', 'A', 1, '1', 'UNMAPPED')]);
  check('Import distinguishes accepted/rejected/pending', mixed.rows.map(r => r.classification).join() === 'accepted,rejected,pending');
  const replay = await importRows('orders', [line('GOOD')]); check('Order replay returns duplicate', replay.rows[0].classification === 'duplicate');
  const changed = await importRows('orders', [line('GOOD', 'A', 2)]); check('Same order key with different content becomes conflict case', changed.rows[0].classification === 'pending');
  await importRows('mapping', [`LE-DEMO,SHOPEE,SHOP-SHOPEE,LIST-A,VAR-A,A,1,${from}`], { shop: 'SHOP-SHOPEE' });
  await importRows('orders', [line('GOOD', 'A', 1, '1', 'READY_TO_SHIP', 'SHOP-SHOPEE', 'SHOPEE')], { shop: 'SHOP-SHOPEE' });
  check('Same sourceOrderId in different channels remains separate', (await workspace('admin', 'SHOP-SHOPEE')).orders.length === 1 && (await workspace()).orders.some(o => o.sourceOrderId === 'GOOD'));
  await importRows('orders', [line('ALL-OR-NOTHING', 'A', 1, '1'), line('ALL-OR-NOTHING', 'B', 1, '2')]);
  let w = await workspace(); let atomic = w.orders.find(o => o.sourceOrderId === 'ALL-OR-NOTHING');
  atomic = await act(atomic, 'RESERVE');
  check('Insufficient second SKU reserves no first SKU', atomic.status === 'AllocationHold' && (await workspace()).stocks[0].reserved === 0);
  await importRows('orders', [line('RACE-1'), line('RACE-2')]);
  w = await workspace(); const racing = w.orders.filter(o => o.sourceOrderId.startsWith('RACE-'));
  const results = await Promise.all(racing.map(o => act(o, 'RESERVE')));
  check('Concurrent HTTP reservations: exactly one success', results.filter(o => o.status === 'Reserved').length === 1 && results.filter(o => o.status === 'AllocationHold').length === 1);
  check('Stock remains nonnegative after race', (await workspace()).stocks[0].reserved === 1 && (await workspace()).stocks[0].atp === 0);
  let winner = results.find(o => o.status === 'Reserved');
  const command = { requestId: crypto.randomUUID(), expectedVersion: winner.version, action: 'RELEASE_FULFILLMENT' };
  const firstRelease = (await call(`/orders/${winner.id}/actions`, command)).payload;
  const secondRelease = (await call(`/orders/${winner.id}/actions`, command)).payload;
  check('Lost ACK retry returns same result and releaseId', firstRelease.releaseId === secondRelease.releaseId && firstRelease.version === secondRelease.version);
  winner = firstRelease;
  await call(`/orders/${winner.id}/actions`, { ...command, action: 'REQUEST_CANCEL', reason: 'different' }, { status: 409 }); check('Reusing requestId with different payload rejected');
  await act(winner, 'PACKED', { expectedVersion: winner.version - 1 }, { status: 409 }); check('Optimistic version rejects stale writes');
  const x1 = await call(`/orders/${winner.id}/release.csv`, undefined, { text: true }); const x2 = await call(`/orders/${winner.id}/release.csv`, undefined, { text: true });
  check('Repeated warehouse export preserves release identity', x1.payload === x2.payload && x1.payload.includes(winner.releaseId));
  winner = await act(winner, 'PAYMENT_RESULT', { paymentState: 'Refunded' });
  check('Refund does not restore physical stock or reservation', (await workspace()).stocks[0].sellablePhysical === 1 && (await workspace()).stocks[0].reserved === 1);
  winner = await act(winner, 'PACKED'); winner = await act(winner, 'HANDED_OVER');
  check('Handover consumes physical stock once', (await workspace()).stocks[0].sellablePhysical === 0 && winner.packageState === 'HANDED_OVER');
  winner = await act(winner, 'SOURCE_EVENT', { sourceRevision: 1, sourceState: 'AWAITING_SHIPMENT' });
  check('Old source event cannot regress handover', winner.packageState === 'HANDED_OVER' && (await workspace()).events.some(e => e.type === 'SOURCE_EVENT' && e.decision === 'Stale'));
  winner = await act(winner, 'REQUEST_CANCEL', { reason: 'Customer request' });
  check('Cancellation request is pending, not effective cancellation', winner.cancelPending && winner.status !== 'Cancelled');
  winner = await act(winner, 'SOURCE_EVENT', { sourceRevision: 2, sourceState: 'CANCELLED' });
  check('Cancellation after handover awaits physical return', winner.status === 'ReturnExpected' && (await workspace()).stocks[0].sellablePhysical === 0);
  winner = await act(winner, 'RETURN_RECEIVED');
  check('Return receipt does not reopen sellable stock', (await workspace()).stocks[0].sellablePhysical === 0 && (await workspace()).stocks[0].nonSellablePhysical === 1);
  await act(winner, 'PUT_AWAY', {}, { status: 409 }); check('Put-away requires successful QC');
  winner = await act(winner, 'QC_PASSED'); winner = await act(winner, 'PUT_AWAY');
  check('Only verified QC plus put-away reopens stock', (await workspace()).stocks[0].sellablePhysical === 1 && (await workspace()).stocks[0].nonSellablePhysical === 0);
  await act(winner, 'PUT_AWAY', {}, { status: 409 }); check('Return cannot increase inventory twice');
  await importRows('orders', [line('CANCEL-BEFORE')]); w = await workspace(); let before = w.orders.find(o => o.sourceOrderId === 'CANCEL-BEFORE');
  before = await act(before, 'RESERVE'); before = await act(before, 'RELEASE_FULFILLMENT'); before = await act(before, 'SOURCE_EVENT', { sourceRevision: 2, sourceState: 'CANCELLED' });
  check('Effective source cancellation waits for warehouse ACK', before.status === 'Released' && before.cancelPending && (await workspace()).stocks[0].reserved === 1);
  before = await act(before, 'HOLD_ACK'); check('Warehouse ACK releases reservation without increasing physical', before.status === 'Cancelled' && (await workspace()).stocks[0].reserved === 0 && (await workspace()).stocks[0].sellablePhysical === 1);
  let c = (await workspace()).cases[0];
  const caseAct = async (action, extra = {}, options = {}) => { const r = await call(`/cases/${c.id}/actions`, { requestId: crypto.randomUUID(), expectedVersion: c.version, action, ...extra }, options); if (!options.status) c = r.payload; return r.payload; };
  await caseAct('WAIT_EXTERNAL', { evidence: 'TICKET-1' });
  await caseAct('CLOSE', { evidence: 'TICKET-1', verifiedOutcome: 'Sent ticket' }, { status: 409 }); check('Ticket alone cannot close exception');
  await caseAct('PROPOSE', { evidence: 'REPLY-1', proposedAction: 'Resolve mapping' });
  await caseAct('APPROVE', {}, { status: 409 }); check('Maker cannot approve own case');
  await caseAct('APPROVE', {}, { user: 'checker' }); await caseAct('CLOSE', { evidence: 'VERIFIED-1', verifiedOutcome: 'Mapping verified' });
  check('Independent approval and verified outcome close case', c.status === 'Closed');
  w = await workspace(); let settings = w.settings;
  const configAct = async (action, options = {}) => { settings = (await call('/settings/actions', { requestId: crypto.randomUUID(), expectedVersion: settings.version, action, checkpoint: 'TEST-CHECKPOINT' }, options)).payload; };
  await configAct('FREEZE'); await preview('orders', [line('FROZEN')], { status: 409 }); check('Frozen local writer rejects imports');
  await call('/settings/actions', { requestId: crypto.randomUUID(), expectedVersion: settings.version, action: 'RECONCILE', checkpoint: 'SELF' }, { status: 409 }); check('Freeze needs independent reconciliation');
  await configAct('RECONCILE', { user: 'checker' }); await configAct('UNFREEZE'); check('Validated checkpoint allows reopening local');
  const report = (await call('/reports?from=' + from + '&to=' + future)).payload;
  check('Report has grain, source coverage, snapshot and definition', report.orderCount > 0 && report.snapshotAt && report.definitionVersion && report.coverage === 'ImportedDataOnly');
  const reportCsv = await call('/reports/export?from=' + from + '&to=' + future, undefined, { text: true }); check('CSV export records report metadata', reportCsv.payload.includes('definitionVersion'));
  const xlsx = await fetch(base + '/api/reports/export?' + new URLSearchParams({ from, to: future, shopId: 'SHOP-DEMO', format: 'xlsx' }), { headers: { Cookie: cookies.admin } });
  assert.equal(xlsx.status, 200);
  const xlsxBytes = Buffer.from(await xlsx.arrayBuffer());
  check('Excel export returns OOXML ZIP file', xlsxBytes.subarray(0, 2).toString() === 'PK');
  await writeFile(join(testDir, 'report.xlsx'), xlsxBytes);
  const beforeRestart = (await workspace()).orders.length;
  await stop(); await start(); await login('admin'); check('SQLite data persists across API restart', (await workspace()).orders.length === beforeRestart);
  console.log(`\n${count} checks passed. Isolated database: ${testDir}`);
} catch (e) { console.error(output.slice(-6000)); throw e; }
finally { await stop(); }
