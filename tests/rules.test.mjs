// The business rules that must always hold (see docs/QA_GUIDE.md). Each test stands for a bug that was found and fixed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, DB_KEY, plantDate } from './helpers/testEnv.mjs';

async function initializedEnv(storage) {
  const env = createTestEnv(storage);
  await env.DB.init();
  return env;
}
const today = plantDate();
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
const tankOf = (DB, id) => DB.getDashboardData('today').tanks.find((t) => t.id === id);
const stockOf = (DB, material) => DB.getInventory().materials.find((m) => m.material === material).available;
const approve = (DB, requestId) => DB.decideQc({ role: 'QC', requestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
const snapshotOf = (env) => JSON.parse(Buffer.from(env.storage.get(DB_KEY), 'base64').toString('utf8'));
const saveSnapshot = (env, snap) => env.storage.set(DB_KEY, Buffer.from(JSON.stringify(snap)).toString('base64'));

const receipt = (DB, over = {}) => DB.saveReceipt({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, grade: 'Standard', tempC: 30, certName: '', tankId: 3, remarks: '', ...over
});
const batch = (DB, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 2', grade: 'PMB 70', outputTankId: 6, bitumenTankId: 1, bitumenQty: 1, bitumenTemp: 175, soapPh: 0, blendTemp: 180,
  mixTime: 90, finishedQty: 1, startTime: '', endTime: '', totalCost: 0, costPerMt: 0, operatorName: 'A. Patel', remarks: '',
  bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0, items: [], ...over
});
const order = (DB, over = {}) => DB.saveSalesOrder({
  customerId: 1, orderDate: today, expectedDate: today, status: 'Confirmed', items: [{ productId: 1, qty: 4, rate: 38500 }], ...over
});
const challan = (DB, soId, over = {}) => DB.saveChallan({
  customerId: 1, soId, dcDate: today, vehicleNo: 'MH-12', dispatch: true, items: [{ productId: 1, qty: 4, rate: 38500 }], ...over
});
const invoice = (DB, over = {}) => DB.createInvoice({
  customerId: 1, invoiceDate: today, dueDate: today, items: [{ productId: 1, qty: 1, rate: 38500 }], issue: true, ...over
});
const soOf = (DB, id) => DB.getSalesContext().orders.find((o) => o.id === id);

// ---------------------------------------------------------------- Saving

test('a save the browser refuses changes nothing, on screen or in storage', async () => {
  const env = await initializedEnv();
  const { DB, localStorage } = env;
  const before = DB.getSalesContext().customers.length;
  const setItem = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.throws(() => DB.saveCustomer({ name: 'No room', state: 'Goa' }), /no storage space/);
  assert.equal(DB.getSalesContext().customers.length, before, 'not left on screen');
  localStorage.setItem = setItem;
  DB.saveCustomer({ name: 'Room again', state: 'Goa' });
  const names = (await initializedEnv(env.storage)).DB.getSalesContext().customers.map((c) => c.name);
  assert.ok(names.includes('Room again') && !names.includes('No room'));
});

test('two tabs: numbers never clash and neither tab loses the other one\'s work', async () => {
  const a = await initializedEnv();
  const b = await initializedEnv(a.storage);
  const shown = a.DB.getGrnContext().nextGrnNo;
  const first = receipt(b.DB); // the other tab saves while our form is open
  const second = receipt(a.DB, { grnNo: shown });
  assert.equal(first.grnNo, shown);
  assert.notEqual(second.grnNo, first.grnNo);
  assert.notEqual(second.lotNo, first.lotNo);
  const all = a.DB.getQcRequests().purchase.map((r) => r.grn_no);
  assert.ok(all.includes(first.grnNo) && all.includes(second.grnNo));
  approve(a.DB, first.qcRequestId);
  assert.throws(() => b.DB.decideQc({ role: 'QC', requestId: first.qcRequestId, decision: 'Rejected', remarks: 'x', fileName: 'y.pdf' }), /already been approved/);
});

test('damaged saved data is reported as damaged and can be discarded', async () => {
  const env = createTestEnv(new Map([[DB_KEY, Buffer.from('not a database').toString('base64')]]));
  await assert.rejects(env.DB.init(), (err) => err.damaged === true);
  env.DB.discardSaved();
  await env.DB.init();
  assert.ok(env.DB.getProducts().length);
});

test('the plant day is the Indian day, and numbers carry the current year', async () => {
  const { DB } = await initializedEnv();
  assert.equal(DB.today(), today);
  assert.ok(DB.nowStamp().startsWith(today));
  const { soNo } = order(DB);
  assert.ok(soNo.startsWith(`SO-${today.slice(0, 4)}-`));
  assert.match(receipt(DB).lotNo, new RegExp(`^LOT-LTX-${today.slice(2).replace(/-/g, '')}-\\d{3}$`));
});

// ---------------------------------------------------------------- Production

test('two rows of one material are checked against stock together', async () => {
  const { DB } = await initializedEnv();
  const have = stockOf(DB, 'Polymer');
  const part = Math.floor(have * 0.6);
  const row = { material: 'Polymer', qty: part, unit: 'kg', lotNo: '' };
  assert.throws(() => batch(DB, { items: [row, { ...row }] }), /Only .* Polymer is in stock/);
  near(stockOf(DB, 'Polymer'), have, 'nothing used');
  batch(DB, { items: [{ ...row, qty: 10 }, { ...row, qty: 15 }] });
  near(stockOf(DB, 'Polymer'), have - 25);
});

test('a batch is refused when the entry cannot be right', async () => {
  const { DB } = await initializedEnv();
  const bitumen = stockOf(DB, 'Bitumen');
  const item = (over) => ({ items: [{ material: 'Polymer', qty: 5, unit: 'kg', ...over }] });
  assert.throws(() => batch(DB, { finishedQty: 1.2 }), /more than the raw material used/);
  assert.throws(() => batch(DB, item({ material: 'bitumen' })), /Bitumen qty/);
  assert.throws(() => batch(DB, item({ material: '' })), /no material/);
  assert.throws(() => batch(DB, item({ material: 'Sand' })), /not in the material list/);
  assert.throws(() => batch(DB, item({ unit: 'L' })), /kept in kg/);
  assert.throws(() => batch(DB, item({ qty: -5 })), /negative/);
  assert.throws(() => batch(DB, { bitumenQty: -1 }), /more than 0/);
  assert.throws(() => batch(DB, { grade: 'RS' }), /Select a grade/);
  assert.throws(() => batch(DB, { outputTankId: 5 }), /output tank/);
  near(stockOf(DB, 'Bitumen'), bitumen);
});

test('water is costed, and yield is worked out by the database', async () => {
  const { DB } = await initializedEnv();
  const { batchId } = batch(DB, { line: 'Line 1', grade: 'RS', outputTankId: 5, finishedQty: 1.8, yieldPct: 12, items: [{ material: 'Water', qty: 1000, unit: 'L' }] });
  const { batch: b, materials } = DB.getBatchDetails(batchId);
  assert.equal(materials.find((m) => m.material === 'Water').cost, 250);
  assert.equal(b.yield_pct, 90);
  near(b.total_raw_cost, materials.reduce((s, m) => s + m.cost, 0));
});

test('a draft batch can always be reopened, keeps its operator, and counts on the day it is submitted', async () => {
  const env = await initializedEnv();
  const draft = batch(env.DB, { isSubmit: false, grade: '', operatorName: 'S. Khan' });
  assert.equal(env.DB.getBatchDetails(draft.batchId).batch.grade, '', 'no grade is invented');
  for (let i = 0; i < 6; i += 1) batch(env.DB, { bitumenQty: 0.1, finishedQty: 0.1 });
  const snap = snapshotOf(env);
  snap.tables.production_batches.find((b) => b.id === draft.batchId).created_at = `${plantDate(-3)} 10:00`;
  saveSnapshot(env, snap);
  const { DB } = await initializedEnv(env.storage);
  assert.ok(DB.getBatchContext('Line 2').recentEntries.some((r) => r.id === draft.batchId));
  batch(DB, { draftId: draft.batchId, operatorName: 'V. Deshmukh' });
  const b = DB.getBatchDetails(draft.batchId).batch;
  assert.equal(b.operator_name, 'S. Khan');
  assert.equal(b.created_at.slice(0, 10), today);
});

// ---------------------------------------------------------------- Purchases

test('a draft receipt can be opened, confirmed under its own number, or deleted', async () => {
  const { DB } = await initializedEnv();
  const a = receipt(DB, { isConfirm: false });
  assert.equal(DB.getGrnContext(a.grnId).draft.grn_no, a.grnNo);
  const done = receipt(DB, { draftId: a.grnId });
  assert.equal(done.grnNo, a.grnNo);
  assert.equal(DB.getGrnContext().drafts.length, 0);
  assert.throws(() => receipt(DB, { draftId: a.grnId }), /already been confirmed or deleted/);
  const b = receipt(DB, { isConfirm: false });
  DB.deleteReceiptDraft(b.grnId);
  assert.equal(DB.getGrnContext().drafts.length, 0);
  assert.throws(() => DB.deleteReceiptDraft(done.grnId), /Only a draft/);
});

test('a receipt needs a supplier, papers, a rate, and the supplier of its PO', async () => {
  const { DB } = await initializedEnv();
  assert.throws(() => receipt(DB, { challanNo: '  ' }), /challan number/);
  assert.throws(() => receipt(DB, { rate: 0 }), /rate/);
  assert.throws(() => receipt(DB, { tareKg: -1 }), /negative/);
  assert.throws(() => receipt(DB, { supplierId: 99 }), /supplier/);
  const [po] = DB.createPurchaseOrders([{ material: 'Latex', qty: 100, rate: 210, supplierId: 5 }]);
  const line = DB.getOpenPoItems().find((i) => i.po_no === po.poNo);
  assert.throws(() => receipt(DB, { supplierId: 3, poItemId: line.id }), /another supplier/);
});

test('the suggested purchase rate is what the supplier charged, without freight and tax', async () => {
  const { DB } = await initializedEnv();
  approve(DB, receipt(DB, { rate: 200, freight: 5000, tax: 1000 }).qcRequestId);
  assert.equal(DB.latestPurchaseRate('Latex'), 200);
  assert.equal(DB.getGrnContext().purchaseRates.Latex, 200);
  assert.equal(DB.latestRate('Latex'), 260, 'costing still uses the landed rate');
  Object.values(DB.getGrnContext().purchaseRates).forEach((r) => assert.equal(r, Math.round(r * 100) / 100, 'fits a 2-decimal box'));
});

test('purchase orders and recipes refuse empty, zero and negative lines', async () => {
  const { DB } = await initializedEnv();
  const po = (over) => () => DB.createPurchaseOrders([{ material: 'Acid', qty: 100, rate: 42, supplierId: 5, ...over }]);
  assert.throws(po({ rate: 0 }), /rate above/);
  assert.throws(po({ qty: -5 }), /quantity above/);
  const bom = (c) => () => DB.saveBom({ name: 'T', productId: 1, outputQty: 10, components: [{ material: 'Bitumen', qty: 6 }, c] });
  assert.throws(bom({ material: '', qty: 1 }), /line 2/);
  assert.throws(bom({ material: 'Acid', qty: 0 }), /quantity above 0 for Acid/);
});

test('"on order" counts only what is still to come, with material under QC', async () => {
  const { DB } = await initializedEnv();
  const bom = DB.getBoms().find((b) => b.components.some((c) => c.material === 'Latex'));
  const onOrder = () => DB.planRequirements([{ bomId: bom.id, qty: 10 }]).find((r) => r.material === 'Latex').onOrder;
  const start = onOrder();
  const [{ poId, poNo }] = DB.createPurchaseOrders([{ material: 'Latex', qty: 100, rate: 210, supplierId: 5 }]);
  const line = DB.getOpenPoItems().find((i) => i.po_no === poNo);
  const po = () => DB.getPurchaseOrders().find((p) => p.id === poId);
  assert.equal(po().open_value, 21000);
  const a = receipt(DB, { poItemId: line.id, grossKg: 12460 });
  const b = receipt(DB, { poItemId: line.id, grossKg: 12500 }); // 60 + 100 kg under QC against 100 ordered
  near(onOrder(), start + 160);
  approve(DB, a.qcRequestId);
  assert.equal(po().open_value, 8400);
  approve(DB, b.qcRequestId);
  near(onOrder(), start);
  assert.equal(po().open_value, 0);
});

// ---------------------------------------------------------------- Sales

test('an order is shipped and billed only once', async () => {
  const { DB } = await initializedEnv();
  const { soId } = order(DB);
  challan(DB, soId);
  const stock = tankOf(DB, 5).current_mt;
  assert.throws(() => challan(DB, soId), /Only 0 MT/);
  assert.throws(() => invoice(DB, { soId, items: [{ productId: 1, qty: 4, rate: 38500 }] }), /Only 0 MT/);
  assert.throws(() => invoice(DB, { soId, items: [{ productId: 2, qty: 1, rate: 39500 }] }), /not on SO-/);
  near(tankOf(DB, 5).current_mt, stock);
});

test('an order whose goods have left cannot be cancelled or rewritten; the challan can always be invoiced', async () => {
  const { DB } = await initializedEnv();
  const { soId } = order(DB);
  const dc = challan(DB, soId);
  assert.throws(() => DB.setSalesOrderStatus(soId, 'Cancelled'), /already left on DC-/);
  assert.throws(() => order(DB, { id: soId, customerId: 3 }), /customer cannot be changed/);
  assert.throws(() => order(DB, { id: soId, status: 'Draft' }), /back to draft/);
  assert.throws(() => order(DB, { id: soId, items: [{ productId: 1, qty: 3, rate: 38500 }] }), /already on a challan/);
  order(DB, { id: soId, items: [{ productId: 1, qty: 6, rate: 38500 }] }); // more is fine
  invoice(DB, { dcId: dc.dcId, items: [] });
  assert.equal(soOf(DB, soId).status, 'Partially invoiced');
});

test('cancelling the last draft challan closes a fully invoiced order', async () => {
  const { DB } = await initializedEnv();
  const { soId } = order(DB, { items: [{ productId: 1, qty: 4, rate: 38500 }] });
  const dc = challan(DB, soId, { dispatch: false, vehicleNo: '', items: [{ productId: 1, qty: 1, rate: 38500 }] });
  assert.throws(() => DB.setSalesOrderStatus(soId, 'Cancelled'), /draft challan/);
  invoice(DB, { soId, items: [{ productId: 1, qty: 3, rate: 38500 }] });
  DB.setChallanStatus(dc.dcId, 'Cancelled');
  assert.equal(soOf(DB, soId).status, 'Partially invoiced');
  invoice(DB, { soId, items: [{ productId: 1, qty: 1, rate: 38500 }] });
  assert.equal(soOf(DB, soId).status, 'Invoiced');
});

test('a draft challan takes its vehicle and date when it is dispatched', async () => {
  const env = await initializedEnv();
  const dc = challan(env.DB, null, { dispatch: false, vehicleNo: '', dcDate: plantDate(-2) });
  assert.throws(() => env.DB.setChallanStatus(dc.dcId, 'Dispatched'), /vehicle/);
  const before = env.DB.getDashboardData('today').sales.dispatchedTodayMt;
  env.DB.setChallanStatus(dc.dcId, 'Dispatched', { vehicleNo: 'MH-14-9' });
  const saved = env.DB.getSalesContext().challans.find((d) => d.id === dc.dcId);
  assert.equal(saved.vehicle_no, 'MH-14-9');
  assert.equal(saved.dc_date, today);
  near(env.DB.getDashboardData('today').sales.dispatchedTodayMt, before + 4);
});

test('every sales document refuses bad rates, quantities, dates and mixed rates', async () => {
  const { DB } = await initializedEnv();
  const one = (over) => ({ items: [{ productId: 1, qty: 1, rate: 38500, ...over }] });
  const makers = [(o) => order(DB, o), (o) => challan(DB, null, o), (o) => invoice(DB, o), (o) => DB.saveQuote({ customerId: 1, quoteDate: today, ...o })];
  makers.forEach((make) => {
    assert.throws(() => make(one({ rate: 0 })), /rate above/);
    assert.throws(() => make(one({ rate: -5 })), /rate above/);
    assert.throws(() => make(one({ qty: -1 })), /quantity above/);
    assert.throws(() => make({ items: [{ productId: 1, qty: 1, rate: 100 }, { productId: 1, qty: 1, rate: 200 }] }), /different rates/);
  });
  assert.throws(() => order(DB, { orderDate: '' }), /order date/);
  assert.throws(() => order(DB, { orderDate: '2026-02-31' }), /order date/);
  assert.throws(() => order(DB, { expectedDate: plantDate(-1) }), /before the order date/);
  assert.throws(() => challan(DB, null, { dcDate: plantDate(3) }), /future date/);
  const { soId } = order(DB);
  assert.throws(() => challan(DB, soId, { dcDate: plantDate(-5) }), /before the order date/);
});

test('a quote or order is only closed by an invoice for its own customer', async () => {
  const { DB } = await initializedEnv();
  const { quoteId } = DB.saveQuote({ customerId: 1, quoteDate: today, items: [{ productId: 1, qty: 1, rate: 38500 }] });
  assert.throws(() => invoice(DB, { customerId: 3, quoteId }), /another customer/);
  assert.throws(() => invoice(DB, { customerId: 3, soId: order(DB).soId }), /must match the sales order/);
});

test('customers: due on receipt is kept, duplicates and wrong-state GSTINs are refused', async () => {
  const { DB } = await initializedEnv();
  const { customerId } = DB.saveCustomer({ name: 'Cash buyer', state: 'Gujarat', gstin: '24AABCC1111C1Z1', termsDays: 0 });
  assert.equal(DB.getSalesContext().customers.find((c) => c.id === customerId).terms_days, 0);
  assert.throws(() => DB.saveCustomer({ name: 'Other name', state: 'Gujarat', gstin: '24aabcc1111c1z1' }), /already in the customer list/);
  assert.throws(() => DB.saveCustomer({ name: 'cash BUYER', state: 'Gujarat' }), /already in the customer list/);
  assert.throws(() => DB.saveCustomer({ name: 'Mixed up', state: 'Maharashtra', gstin: '24AABCC2222C1Z1' }), /does not belong/);
});

// ---------------------------------------------------------------- Money

test('money adds up to the paisa', async () => {
  const { DB } = await initializedEnv();
  // Half a paisa rounds up even when the computer stores it slightly low.
  const t = DB.computeTotals([{ qty: 1, rate: 57766.5 }], 'Gujarat');
  assert.equal(t.igst, 10397.97);
  assert.equal(DB.computeTotals([{ qty: 1, rate: 100.05 }], 'Maharashtra').cgst, 9);
  assert.equal(DB.computeTotals([{ qty: 0.5, rate: 0.33 }, { qty: 0.5, rate: 0.33 }], 'Goa').subtotal, 0.34, 'total = sum of printed lines');

  const inv = invoice(DB);
  const total = inv.totals.total;
  assert.throws(() => DB.recordPayment({ invoiceId: inv.invoiceId, amount: total + 0.01 }), /exceeds/);
  DB.recordPayment({ invoiceId: inv.invoiceId, amount: Math.round((total - 0.01) * 100) / 100 });
  assert.equal(DB.getInvoice(inv.invoiceId).status, 'Partially paid', 'one paisa is still due');
  DB.recordPayment({ invoiceId: inv.invoiceId, amount: 0.01 });
  assert.equal(DB.getInvoice(inv.invoiceId).status, 'Paid');
});

test('exactly the invoiced quantity can be returned, down to the kilogram', async () => {
  const { DB } = await initializedEnv();
  const inv = invoice(DB, { items: [{ productId: 1, qty: 1.125, rate: 38000 }] });
  assert.throws(() => DB.createSalesReturn({ invoiceId: inv.invoiceId, items: [{ productId: 1, qty: 1.13 }] }), /can still be returned/);
  const r = DB.createSalesReturn({ invoiceId: inv.invoiceId, items: [{ productId: 1, qty: 1.125 }] });
  assert.equal(r.creditTotal, inv.totals.total);
});

test('a month-end subscription returns to the 31st after a short month', async () => {
  const { DB } = await initializedEnv();
  const { subscriptionId } = DB.saveSubscription({ customerId: 1, productId: 1, qty: 1, rate: 38000, frequency: 'Monthly', startDate: '2026-01-31' });
  const next = () => { DB.generateSubscriptionInvoice(subscriptionId); return DB.getSalesContext().subscriptions.find((s) => s.id === subscriptionId).next_date; };
  assert.deepEqual([next(), next(), next()], ['2026-02-28', '2026-03-31', '2026-04-30']);
});

test('"to invoice" counts only what has not been billed', async () => {
  const { DB } = await initializedEnv();
  const { soId } = order(DB, { items: [{ productId: 1, qty: 10, rate: 10000 }] });
  assert.equal(soOf(DB, soId).to_invoice, 118000);
  invoice(DB, { soId, items: [{ productId: 1, qty: 4, rate: 10000 }] });
  assert.equal(soOf(DB, soId).to_invoice, 70800);
});

// ---------------------------------------------------------------- Dashboards and roles

test('a QC rejection is alerted by the day of the decision, and every low tank is alerted', async () => {
  const env = createTestEnv();
  env.localStorage.setItem('petrochem_erp_session_v1', JSON.stringify({ name: 'V. Deshmukh', role: 'Manager' }));
  await env.docListeners.DOMContentLoaded[0]();
  const { DB, App } = env;
  const old = batch(DB, { bitumenQty: 0.1, finishedQty: 0.1 });
  const snap = snapshotOf(env);
  snap.tables.production_batches.find((b) => b.id === old.batchId).created_at = `${plantDate(-6)} 10:00`;
  snap.tables.tanks.forEach((t) => { if (t.id === 4) t.current_mt = 0; });
  saveSnapshot(env, snap);
  DB.decideQc({ role: 'QC', requestId: old.qcRequestId, decision: 'Rejected', remarks: 'late', fileName: 'l.pdf' });
  assert.ok(DB.getDashboardData('today').qcFails.some((b) => b.id === old.batchId));
  await App.navigate('dashboard');
  const { innerHTML } = env.document.getElementById('main-content');
  assert.ok(innerHTML.includes(`${old.batchNo} (PMB 70) rejected by QC`));
  assert.ok(innerHTML.includes('Polymer store at 0% (reorder at 25%)'));
});

test('a saved session with an unknown role is not let in', async () => {
  for (const role of [undefined, 'Owner', 'toString']) {
    const env = createTestEnv();
    env.localStorage.setItem('petrochem_erp_session_v1', JSON.stringify({ name: 'X', role }));
    await env.docListeners.DOMContentLoaded[0]();
    assert.equal(env.App.getUser(), null, String(role));
    assert.equal(env.App.canAccess('sales', { role }), false);
    assert.equal(env.App.canSeeCosts({ role }), false);
  }
});
