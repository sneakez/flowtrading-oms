import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { once } from 'node:events';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '..');
const testRoot = join(repo, '.test-data');
await mkdir(testRoot, { recursive: true });
const data = await mkdtemp(join(testRoot, 'warehouse-'));
const wmsDll = process.argv[2] && resolve(process.argv[2]);
const omsDll = process.argv[3] ? resolve(process.argv[3]) : join(repo, 'backend', 'bin', 'Debug', 'net10.0', 'NexusOms.Api.dll');
const pimDll = process.argv[4] && resolve(process.argv[4]);
const financeDll = process.argv[5] && resolve(process.argv[5]);
if (!wmsDll || Boolean(pimDll) !== Boolean(financeDll)) throw new Error('Usage: node scripts/test-warehouse.mjs <Wms.Api.dll> [NexusOms.Api.dll [PIM.Api.dll Finance.Api.dll]]');
const wms = 'http://127.0.0.1:65118';
const oms = 'http://127.0.0.1:65080';
const pim = 'http://127.0.0.1:65212';
const finance = 'http://127.0.0.1:65216';
const token = crypto.randomUUID();
const pimToken = crypto.randomUUID();
const children = [];
let logs = '';
let cookie = '';
let warehouseCookie = '';
let warehouseCsrf = '';
let checks = 0;
const sku = 'NXS-CBL-008';
const gtinBody = String(Date.now()).slice(-12).padStart(12, '0');
const gtinCheckDigit = (10 - [...gtinBody].reverse().reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 3 : 1), 0) % 10) % 10;
const uniqueGtin = gtinBody + gtinCheckDigit;
const legalEntity = 'LE-DEMO';
const sourceShop = 'SHOP-DEMO';
const financeShop = 'TIKTOK-HCM';
const sourceOrderId = 'WMS-UAT';
const startTime = new Date().toISOString();
const date = startTime.slice(0, 10);
const demo = { ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development' };

async function start(dll, base, health, extraEnv) {
  const child = spawn('dotnet', [dll, '--urls', base], {
    cwd: import.meta.dirname, env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  child.on('error', error => { logs += error.message; });
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  children.push(child);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    const response = await fetch(base + health, { signal: AbortSignal.timeout(500) }).catch(() => null);
    if (response?.ok && child.exitCode === null) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`API startup failed at ${base}\n${logs}`);
}

async function call(base, path, body, expected = 200, headers = {}) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const payload = await response.json().catch(() => null);
  assert.equal(response.status, expected, `${path} ${JSON.stringify(payload)}`);
  checks++;
  return { response, payload };
}

const omsRequest = async (path, body, expected) =>
  (await call(oms, '/api' + path + '?shopId=SHOP-DEMO', body, expected,
    { Cookie: cookie, 'X-Nexus-Request': '1' })).payload;
const wmsRequest = async (path, body, expected, authenticated = false) =>
  (await call(wms, '/api/wms' + path, body, expected,
    path.startsWith('/integrations/') ? (authenticated ? { Authorization: 'Bearer ' + token } : {})
      : { Cookie: warehouseCookie, 'X-CSRF-TOKEN': warehouseCsrf })).payload;

async function signInWarehouse() {
  const csrf = await call(wms, '/api/wms/auth/csrf');
  const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]);
  const signedIn = await call(wms, '/api/wms/auth/login', { username: 'operator', password: 'WmsDemo!2026' }, 200,
    { Cookie: cookies(csrf.response).join('; '), 'X-CSRF-TOKEN': csrf.payload.requestToken });
  warehouseCookie = [...cookies(csrf.response), ...cookies(signedIn.response)].join('; ');
  warehouseCsrf = (await call(wms, '/api/wms/auth/csrf', undefined, 200, { Cookie: warehouseCookie })).payload.requestToken;
}

function sessionHeader(response) {
  return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
}

async function until(check, label) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function prepareCatalog(from) {
  if (!pimDll) return { sku, name: 'Test cable', uom: 'EA', listingId: 'LIST', variantId: 'VAR', mappingVersion: 1, effectiveAt: from };
  await start(pimDll, pim, '/health', {
    ...demo,
    ConnectionStrings__PimDb: 'Data Source=' + join(data, 'pim.db'),
    DataProtection__Path: join(data, 'pim-keys'),
    OmsIntegration__Enabled: 'true', OmsIntegration__Endpoint: oms + '/internal/contracts/H03/events',
    OmsIntegration__Token: pimToken, OmsIntegration__LegalEntityId: 'DEMO-ENTITY', OmsIntegration__ShopId: sourceShop,
  });
  async function signIn(username) {
    const login = await call(pim, '/api/pim/auth/login', { username, password: 'PimDemo!2026' });
    return { Cookie: sessionHeader(login.response), 'X-CSRF-Token': login.payload.csrfToken };
  }
  const editor = await signIn('editor');
  const approver = await signIn('approver');
  const catalogAdmin = await signIn('admin');
  const write = async (path, body, status, headers, key = crypto.randomUUID()) =>
    (await call(pim, '/api/pim' + path, body, status, { ...headers, 'Idempotency-Key': key })).payload;
  const product = await write('/products', {
    legalEntityId: 'DEMO-ENTITY', sku, name: 'Cable from PIM', family: 'Cables', brandCode: 'uat', uom: 'EA',
    gtin: uniqueGtin, netWeight: 0.2, grossWeight: 0.3, length: 10, width: 5, height: 3,
    countryOfOrigin: 'VN', returnPolicy: 'UAT return policy', contactEmail: 'uat@example.test',
    currency: 'VND', costMinor: 10000, salePriceMinor: 40000, sellerFeeRate: 0.1,
    voucherFundingMinor: 0, minimumMarginRate: 0, otherCostsMinor: 0,
  }, 201, catalogAdmin);
  const image = new FormData();
  image.set('legalEntityId', 'DEMO-ENTITY'); image.set('productId', product.id);
  image.set('code', 'uat-main'); image.set('label', 'UAT asset'); image.set('isMain', 'true');
  image.set('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'uat.png');
  const assetResponse = await fetch(pim + '/api/pim/assets/upload', { method: 'POST', headers: { ...editor, 'Idempotency-Key': crypto.randomUUID() }, body: image });
  assert.equal(assetResponse.status, 201, `PIM asset upload ${assetResponse.status}: ${await assetResponse.text()}`); checks++;
  const readyProduct = (await call(pim, `/api/pim/products/${product.id}`, undefined, 200, editor)).payload;
  const reviewed = await write(`/products/${product.id}/submit-review`, { expectedVersion: readyProduct.version }, 200, editor);
  const approved = await write(`/products/${product.id}/approve`, { expectedVersion: reviewed.version, acceptedWarnings: [] }, 200, approver);
  const mapping = await write('/mappings', { legalEntityId: 'DEMO-ENTITY', productId: product.id, channel: 'TIKTOK',
    shopId: sourceShop, listingId: 'LIST', variantId: 'VAR', effectiveAt: from, uom: product.uom }, 200, editor);
  const exportInput = { legalEntityId: 'DEMO-ENTITY', shopId: sourceShop, productId: product.id,
    mappingId: mapping.id, expectedProductVersion: approved.version };
  const exported = await write('/exports', exportInput, 200, approver, 'commerce-uat-export');
  assert.equal((await write('/exports', exportInput, 200, approver, 'commerce-uat-export')).id, exported.id);
  const outbox = async () => (await call(pim, '/api/pim/outbox?legalEntityId=DEMO-ENTITY', undefined, 200, catalogAdmin)).payload;
  const byStatus = (items, status) => items.find(item => {
    const event = JSON.parse(item.payloadJson);
    return event.data.skuId === product.id && event.data.status === status;
  });
  await until(async () => (byStatus(await outbox(), 'ACTIVE')?.attempts ?? 0) > 0, 'first delivery while OMS is stopped');
  return { sku: product.sku, name: product.name, uom: product.uom, listingId: mapping.listingId,
    variantId: mapping.variantId, mappingVersion: mapping.mappingVersion, effectiveAt: new Date(mapping.effectiveAt).toISOString(),
    confirmed: async status => {
      const row = byStatus(await outbox(), status);
      return row?.processedAt && JSON.parse(row.payloadJson);
    },
    withdraw: effectiveAt => write(`/mappings/${mapping.id}/supersede`, { expectedVersion: mapping.version, effectiveAt }, 200, editor) };
}

const orderColumns = 'legalEntityId,channel,shopId,sourceOrderId,sourceLineId,sourceRevision,sourceState,listingId,variantId,qty,netMinor,currency,orderAt';
function orderCsv(catalog, id, quantity, orderAt = startTime) {
  return [legalEntity, 'TIKTOK', sourceShop, id, 'L1', 1, 'AWAITING_SHIPMENT',
    catalog.listingId, catalog.variantId, quantity, 100000, 'VND', orderAt].join(',');
}

async function importOms(kind, columns, row) {
  const periodFrom = new Date(Date.now() - 86400000).toISOString();
  const periodTo = new Date(Date.now() + 86400000).toISOString();
  const batch = await omsRequest('/imports/preview', { kind, csv: columns + '\r\n' + row, fileName: 'test.csv', periodFrom, periodTo });
  const committed = await omsRequest(`/imports/${batch.id}/commit`, {});
  assert.equal(committed.rows[0].classification, 'accepted', kind + ': ' + JSON.stringify(committed.rows[0]));
}

async function seedOms(catalog) {
  const login = await call(oms, '/api/login', { username: 'admin', password: 'LocalOms!2026' }, 200, { 'X-Nexus-Request': '1' });
  cookie = sessionHeader(login.response);
  const batches = pimDll ? [] : [
    ['sku', 'legalEntityId,skuId,name,uom,serialRequired', `${legalEntity},${catalog.sku},${catalog.name},${catalog.uom},false`],
    ['mapping', 'legalEntityId,channel,shopId,listingId,variantId,skuId,mappingVersion,effectiveAt', `${legalEntity},TIKTOK,${sourceShop},${catalog.listingId},${catalog.variantId},${catalog.sku},${catalog.mappingVersion},${catalog.effectiveAt}`],
  ];
  if (pimDll) {
    const event = await until(() => catalog.confirmed('ACTIVE'), 'PIM outbox acknowledgement');
    const handoff = { event, sku: catalog.sku, productName: catalog.name, effectiveUntil: null };
    const endpoint = '/internal/contracts/H03/events';
    const headers = { 'X-Nexus-Request': '1', Authorization: 'Bearer ' + pimToken };
    await call(oms, endpoint, handoff, 401, { 'X-Nexus-Request': '1' });
    await call(oms, endpoint, handoff, 200, headers);
    await call(oms, endpoint, { ...handoff, sku: 'DIFFERENT-SKU' }, 409, headers);
    const projected = await omsRequest('/workspace');
    assert.equal(projected.mappings.filter(item => item.listingId === catalog.listingId).length, 1);
    assert.equal(projected.skus.find(item => item.skuId === catalog.sku).name, catalog.name);
  }
  batches.push(
    ['opening_stock', 'legalEntityId,warehouseId,locationId,skuId,sellablePhysical,nonSellablePhysical,reserved,buffer,snapshotAt', `${legalEntity},WH-DEMO,A-02-04,${catalog.sku},60,0,0,2,${startTime}`],
    ['orders', orderColumns, orderCsv(catalog, sourceOrderId, 3)],
  );
  for (const batch of batches) await importOms(...batch);
  return (await omsRequest('/workspace')).orders.find(item => item.sourceOrderId === sourceOrderId);
}

async function recordFinance(order, warehouseReceipt) {
  await start(financeDll, finance, '/health', {
    ...demo,
    ConnectionStrings__FinanceDb: 'Data Source=' + join(data, 'finance.db'),
    DataProtection__Path: join(data, 'finance-keys'),
  });
  const login = await call(finance, '/api/auth/login', { username: 'maker', password: 'FinanceDemo!2026' }, 200, { 'X-Finance-Client': 'web' });
  const headers = { Cookie: sessionHeader(login.response), 'X-Finance-Client': 'web' };
  const write = async (path, body, status = 200) => (await call(finance, '/api/finance/extensions' + path, body, status, headers)).payload;
  const line = order.lines[0];
  const orderInput = { externalId: order.sourceOrderId + ':' + line.sourceLineId, orderId: order.sourceOrderId,
    shopCode: financeShop, legalEntity, channel: 'TIKTOK', currency: 'VND', sku: line.skuId,
    skuGroup: 'Cables', quantity: line.qty, netAmount: line.netMinor, occurredOn: date, evidence: warehouseReceipt.code };
  const posted = await write('/orders', orderInput);
  assert.equal((await write('/orders', orderInput)).id, posted.id);
  const refund = { orderLineId: posted.id, sourceRefundId: order.sourceOrderId + ':REFUND',
    amount: orderInput.netAmount, confirmedOn: date, evidence: warehouseReceipt.code };
  const confirmed = await write('/refunds/external-confirmations', refund);
  assert.equal((await write('/refunds/external-confirmations', refund)).id, confirmed.id);
  await write('/refunds/external-confirmations', { ...refund, amount: refund.amount + 1 }, 400);
}

const action = (order, action, expected, details = {}) => omsRequest(`/orders/${order.id}/actions`, {
  requestId: crypto.randomUUID(), expectedVersion: order.version, action, evidence: 'test', occurredAt: new Date().toISOString(), ...details,
}, expected);

try {
  const wmsEnv = { ConnectionStrings__WmsDb: 'Data Source=' + join(data, 'wms.db'),
    OmsIntegration__WarehouseId: 'WH-DEMO', OmsIntegration__Token: token,
    ASPNETCORE_ENVIRONMENT: 'Development', DOTNET_ENVIRONMENT: 'Development',
    WmsSecurity__DataProtectionPath: join(data, 'wms-keys') };
  await start(wmsDll, wms, '/health', wmsEnv);
  await signInWarehouse();
  const catalog = await prepareCatalog(new Date(Date.now() - 86400000).toISOString());
  await start(omsDll, oms, '/api/health', { ...demo, DataPath: join(data, 'oms.db'), Wms__BaseUrl: wms,
    Wms__Token: token, Wms__DefaultLocation: 'A-02-04', PimIntegration__Enabled: String(Boolean(pimDll)),
    PimIntegration__Token: pimToken, PimIntegration__SourceLegalEntityId: 'DEMO-ENTITY',
    PimIntegration__SourceShopId: sourceShop, PimIntegration__TargetShopId: sourceShop });
  let order = await seedOms(catalog);
  order = await action(order, 'RESERVE');
  assert.equal(order.status, 'Reserved');
  order = await action(order, 'RELEASE_FULFILLMENT');
  const readBin = async () => (await wmsRequest('/inventory')).find(row => row.sku === sku && row.location === 'A-02-04');
  const before = await readBin();
  const dispatch = `/orders/${order.id}/warehouse/dispatch`;
  const sync = `/orders/${order.id}/warehouse/sync`;
  const commandPath = `/integrations/oms/releases/${order.releaseId}`;
  await wmsRequest(commandPath, undefined, 401);
  const link = await omsRequest(dispatch, {});
  const retry = await omsRequest(dispatch, {});
  assert.deepEqual(link, retry);
  assert.equal((await readBin()).reserved, before.reserved + 3);
  await action(order, 'PACKED', 409);
  const id = link.lines[0].workOrderId;
  const work = `/work-orders/${id}`;
  await wmsRequest(work + '/transition', { status: 'Picking' });
  await wmsRequest(work + '/scan', { code: 'OTHER' }, 400);
  await wmsRequest(work + '/scan', { code: sku });
  await wmsRequest(work + '/transition', { status: 'Packed' });
  assert.equal((await readBin()).onHand, before.onHand);
  assert.equal((await omsRequest(sync, {})).order.packageState, 'PACKED');
  await wmsRequest(work + '/transition', { status: 'HandedOver' });
  const completed = await omsRequest(sync, {});
  assert.equal(completed.order.packageState, 'HANDED_OVER');
  assert.equal((await omsRequest(sync, {})).order.version, completed.order.version);
  assert.equal((await readBin()).onHand, before.onHand - 3);
  assert.equal((await readBin()).reserved, before.reserved);
  assert.equal((await omsRequest('/workspace')).stocks[0].sellablePhysical, 57);
  assert.equal((await wmsRequest(commandPath, undefined, 200, true)).lines[0].status, 'HandedOver');
  order = await action(completed.order, 'DELIVERY_FAILED');
  order = await action(order, 'PAYMENT_RESULT', 200, { paymentState: 'Refunded' });
  assert.equal((await readBin()).onHand, before.onHand - 3);
  const rma = await wmsRequest('/work-orders', {
    kind: 'Rma', partner: 'Pilot shop', reference: link.lines[0].code, owner: 'QC',
    location: 'A-02-04', sku, quantity: 3,
  }, 201);
  const returnPath = `/work-orders/${rma.id}/transition`;
  await wmsRequest(returnPath, { status: 'PhysicallyReceived' });
  order = await action(order, 'RETURN_RECEIVED', 200, { evidence: rma.code });
  const quarantine = await readBin();
  assert.equal(quarantine.onHand, before.onHand);
  assert.equal(quarantine.quarantine, before.quarantine + 3);
  assert.equal(quarantine.atp, before.atp - 3);
  assert.equal((await omsRequest('/workspace')).stocks[0].sellablePhysical, 57);
  await wmsRequest(returnPath, { status: 'QcAccepted' });
  order = await action(order, 'QC_PASSED', 200, { evidence: rma.code });
  await wmsRequest(returnPath, { status: 'Restocked', disposition: 'Restock' });
  await wmsRequest(returnPath, { status: 'Restocked', disposition: 'Restock' });
  order = await action(order, 'PUT_AWAY', 200, { evidence: rma.code });
  assert.equal(order.status, 'Returned');
  assert.equal((await readBin()).atp, before.atp);
  assert.equal((await omsRequest('/workspace')).stocks[0].sellablePhysical, 60);
  await importOms('orders', orderColumns, orderCsv(catalog, 'CANCEL-BEFORE-HANDOVER', 1));
  let cancelled = (await omsRequest('/workspace')).orders.find(item => item.sourceOrderId === 'CANCEL-BEFORE-HANDOVER');
  cancelled = await action(cancelled, 'RESERVE');
  cancelled = await action(cancelled, 'RELEASE_FULFILLMENT');
  const cancelLink = await omsRequest(`/orders/${cancelled.id}/warehouse/dispatch`, {});
  cancelled = await action(cancelled, 'SOURCE_EVENT', 200, { sourceRevision: 2, sourceState: 'CANCELLED' });
  assert.equal(cancelled.cancelPending, true);
  await wmsRequest(`/work-orders/${cancelLink.lines[0].workOrderId}/transition`, { status: 'Cancelled', reason: 'Source cancellation confirmed' });
  const cancelledSync = await omsRequest(`/orders/${cancelled.id}/warehouse/sync`, {});
  assert.equal(cancelledSync.order.status, 'Cancelled');
  assert.equal((await readBin()).onHand, before.onHand);
  assert.equal((await readBin()).reserved, before.reserved);
  if (financeDll) await recordFinance(order, rma);
  if (pimDll) {
    const effectiveUntil = new Date().toISOString();
    await catalog.withdraw(effectiveUntil);
    await until(() => catalog.confirmed('WITHDRAWN'), 'mapping withdrawal');
    const later = new Date(Date.parse(effectiveUntil) + 1000).toISOString();
    const preview = await omsRequest('/imports/preview', {
      kind: 'orders', csv: orderColumns + '\r\n' + orderCsv(catalog, 'AFTER-MAPPING-WITHDRAWAL', 1, later),
      fileName: 'test.csv', periodFrom: startTime, periodTo: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(preview.rows[0].classification, 'pending');
    assert.equal((await omsRequest('/workspace')).orders.find(item => item.id === order.id).lines[0].skuId, sku);
  }
  console.log(`${financeDll ? 'PIM → OMS → WMS → Finance handoff' : 'OMS + WMS HTTP pilot'} passed ${checks} HTTP checks. Isolated data: ${data}`);
} catch (error) {
  console.error(logs.slice(-6000));
  throw error;
} finally {
  await Promise.all(children.map(async child => {
    if (child.exitCode === null && child.pid) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
  }));
}
