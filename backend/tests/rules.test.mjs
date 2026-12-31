// The business rules that must always hold (see docs/QA_GUIDE.md). Each test stands for a bug that was found and fixed.
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initializedEnv, newFile, openEnv, plantDate, saveSnapshot, snapshotOf } from './helpers/env.mjs';

const today = plantDate();
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
const tankOf = (DB, id) => DB.getDashboardData('today').tanks.find((t) => t.id === id);
const stockOf = (DB, material) => DB.getInventory().materials.find((m) => m.material === material).available;
const approve = (DB, requestId) => DB.decideQc({ role: 'QC', requestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });

const receipt = (DB, over = {}) => DB.saveReceipt({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, remarks: '', ...over
});
const batch = (DB, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 2', grade: 'PMB 70', outputTankId: 6, bitumenTankId: 1, bitumenQty: 1, bitumenTemp: 175, soapPh: 0, blendTemp: 180,
  mixTime: 90, containers: [{ capacityKg: 1000, count: 1 }], startTime: '', endTime: '', totalCost: 0, costPerMt: 0, operatorName: 'A. Patel', remarks: '',
  bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0, items: [], ...over
});
const challan = (DB, over = {}) => DB.saveChallan({
  customerId: 1, dcDate: today, vehicleNo: 'MH-12', dispatch: true, items: [{ productId: 1, qty: 4, rate: 38500 }], ...over
});
const invoice = (DB, over = {}) => DB.createInvoice({
  customerId: 1, invoiceDate: today, dueDate: today, items: [{ productId: 1, qty: 1, rate: 38500 }], issue: true, ...over
});

// ---------------------------------------------------------------- Saving

test('a save that fails half way changes nothing', async () => {
  const env = await initializedEnv();
  const { DB, handle } = env;
  const before = snapshotOf(env);
  // The last write of a batch is its QC request: make exactly that one fail, as a full disk would.
  handle.exec("CREATE TRIGGER disk_full BEFORE INSERT ON qc_requests BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.throws(() => batch(DB), /disk full/);
  handle.exec('DROP TRIGGER disk_full');
  assert.deepEqual(snapshotOf(env), before, 'no stock, lot or batch was changed');
  assert.ok(batch(DB).batchNo, 'the next save works');
});

test('a damaged database file is refused and left untouched', async () => {
  const file = newFile();
  fs.writeFileSync(file, 'not a database, but maybe someone can still recover it');
  assert.throws(() => openEnv(file), /not a database/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not a database, but maybe someone can still recover it');
});

test('a database with real data is never filled with demo data, rebuilt or reset', async () => {
  const file = newFile();
  const { DB } = openEnv(file, { demo: false });
  assert.equal(DB.getProducts().length, 0, 'starts empty');
  DB.saveCustomer({ name: 'Real customer', state: 'Goa' });
  assert.throws(() => DB.resetDemo(), /real plant data/);
  const reopened = openEnv(file, { demo: true }); // demo switched on by mistake
  assert.deepEqual(reopened.DB.getSalesContext().customers.map((c) => c.name), ['Real customer']);
  assert.equal(reopened.DB.getProducts().length, 0);
});

test('two tabs: numbers never clash and neither tab loses the other one\'s work', async () => {
  const a = await initializedEnv();
  const b = await initializedEnv(a.file);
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

test('the plant day is the Indian day, and numbers carry the current year', async () => {
  const { DB } = await initializedEnv();
  assert.equal(DB.dateOffset(0), today);
  assert.ok(DB.nowStamp().startsWith(today));
  const { dcNo } = challan(DB);
  assert.ok(dcNo.startsWith(`DC-${today.slice(0, 4)}-`));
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
  assert.throws(() => batch(DB, { containers: [{ capacityKg: 1200, count: 1 }] }), /more than the raw material used/);
  assert.throws(() => batch(DB, item({ material: 'bitumen' })), /Bitumen qty/);
  assert.throws(() => batch(DB, item({ material: '' })), /no material/);
  assert.throws(() => batch(DB, item({ material: 'Sand' })), /not in the material list/);
  assert.throws(() => batch(DB, item({ unit: 'L' })), /kept in kg/);
  assert.throws(() => batch(DB, item({ qty: -5 })), /negative/);
  assert.throws(() => batch(DB, { bitumenQty: -1 }), /cannot be negative/);
  assert.throws(() => batch(DB, { grade: 'RS' }), /Select a grade/);
  assert.throws(() => batch(DB, { outputTankId: 5 }), /output tank/);
  near(stockOf(DB, 'Bitumen'), bitumen);
});

test('water is costed, and yield is worked out by the database', async () => {
  const { DB } = await initializedEnv();
  const { batchId } = batch(DB, { line: 'Line 1', grade: 'RS', outputTankId: 5, containers: [{ capacityKg: 900, count: 2 }], yieldPct: 12, items: [{ material: 'Water', qty: 1000, unit: 'L' }] });
  const { batch: b, materials } = DB.getBatchDetails(batchId);
  assert.equal(materials.find((m) => m.material === 'Water').cost, 250);
  assert.equal(b.yield_pct, 90);
  near(b.total_raw_cost, materials.reduce((s, m) => s + m.cost, 0));
});

test('a draft batch can always be reopened, keeps its operator, and counts on the day it is submitted', async () => {
  const env = await initializedEnv();
  const draft = batch(env.DB, { isSubmit: false, grade: '', operatorName: 'S. Khan' });
  assert.equal(env.DB.getBatchDetails(draft.batchId).batch.grade, '', 'no grade is invented');
  for (let i = 0; i < 6; i += 1) batch(env.DB, { bitumenQty: 0.1, containers: [{ capacityKg: 100, count: 1 }] });
  const snap = snapshotOf(env);
  snap.tables.production_batches.find((b) => b.id === draft.batchId).created_at = `${plantDate(-3)} 10:00`;
  saveSnapshot(env, snap);
  const { DB } = await initializedEnv(env.file);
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
  assert.throws(po({ qty: -5 }), /cannot be negative/);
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

// Challans and invoices made while the app still had quotes and sales orders keep their links, and the old rows stay.
test('old documents linked to a sales order or quote still work, whatever the state of that order', async () => {
  for (const orderStatus of ['Confirmed', 'Cancelled', 'Invoiced']) {
    const env = await initializedEnv();
    const sent = challan(env.DB);
    const draft = challan(env.DB, { dispatch: false, vehicleNo: '' });
    const bill = invoice(env.DB, { issue: false });
    env.use();
    env.handle.exec(`
      INSERT INTO sales_orders (id, so_no, customer_id, order_date, status, total, created_at) VALUES (7, 'SO-OLD-7', 1, '${today}', '${orderStatus}', 100, '${today}');
      INSERT INTO so_items (so_id, product_id, qty, rate, amount) VALUES (7, 1, 1, 38500, 38500);
      INSERT INTO quotes (id, quote_no, customer_id, quote_date, status, converted_to, created_at) VALUES (8, 'QT-OLD-8', 1, '${today}', 'Converted', 'SO-OLD-7', '${today}');
      INSERT INTO quote_items (quote_id, product_id, qty, rate, amount) VALUES (8, 1, 1, 38500, 38500);
      UPDATE delivery_challans SET so_id = 7 WHERE id IN (${sent.dcId}, ${draft.dcId});
      UPDATE invoices SET so_id = 7, quote_id = 8 WHERE id = ${bill.invoiceId};`);
    const { DB } = await initializedEnv(env.file);
    const old = () => ['sales_orders', 'so_items', 'quotes', 'quote_items'].map((t) => snapshotOf(env).tables[t]);
    const before = old();

    assert.equal(DB.getSalesContext().challans.find((d) => d.id === sent.dcId).so_no, 'SO-OLD-7');
    const stock = tankOf(DB, 5).current_mt;
    DB.setChallanStatus(draft.dcId, 'Dispatched', { vehicleNo: 'MH-14-9' });
    near(tankOf(DB, 5).current_mt, stock - 4);
    DB.setChallanStatus(sent.dcId, 'Delivered');
    DB.issueInvoice(bill.invoiceId);
    const bills = [bill.invoiceId, ...[sent, draft].map((d) => invoice(DB, { dcId: d.dcId, items: [] }).invoiceId)];
    near(tankOf(DB, 5).current_mt, stock - 5, 'each load leaves once');
    for (const id of bills) {
      const inv = DB.getInvoice(id);
      assert.equal(inv.so_no, 'SO-OLD-7');
      DB.recordPayment({ invoiceId: id, amount: inv.total });
      assert.equal(DB.getInvoice(id).status, 'Paid');
    }
    assert.deepEqual(old(), before, 'the old rows are not changed');
  }
});

test('new documents have no sales order or quote, even when an old page sends one', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const dc = challan(DB, { soId: 1 });
  const inv = invoice(DB, { soId: 1, quoteId: 1 });
  const { tables } = snapshotOf(env);
  assert.equal(tables.delivery_challans.find((d) => d.id === dc.dcId).so_id, null);
  const saved = tables.invoices.find((i) => i.id === inv.invoiceId);
  assert.deepEqual([saved.so_id, saved.quote_id], [null, null]);
  for (const t of ['sales_orders', 'so_items', 'quotes', 'quote_items']) assert.deepEqual(tables[t], [], `the demo has no ${t}`);
});

test('a draft challan takes its vehicle and date when it is dispatched', async () => {
  const env = await initializedEnv();
  const dc = challan(env.DB, { dispatch: false, vehicleNo: '', dcDate: plantDate(-2) });
  assert.throws(() => env.DB.setChallanStatus(dc.dcId, 'Dispatched'), /vehicle/);
  const before = env.DB.getDashboardData('today').sales.dispatchedTodayMt;
  env.DB.setChallanStatus(dc.dcId, 'Dispatched', { vehicleNo: 'MH-14-9' });
  const saved = env.DB.getSalesContext().challans.find((d) => d.id === dc.dcId);
  assert.equal(saved.vehicle_no, 'MH-14-9');
  assert.equal(saved.dc_date, today);
  near(env.DB.getDashboardData('today').sales.dispatchedTodayMt, before + 4);
});

test('a draft challan can be cancelled: no stock moves, and it cannot be dispatched any more', async () => {
  const { DB } = await initializedEnv();
  const stock = tankOf(DB, 5).current_mt;
  const { dcId } = challan(DB, { dispatch: false });
  DB.setChallanStatus(dcId, 'Cancelled');
  assert.throws(() => DB.setChallanStatus(dcId, 'Dispatched'), /Only draft challans/);
  assert.throws(() => invoice(DB, { dcId }), /not dispatched/);
  assert.equal(DB.getSalesContext().challans.find((d) => d.id === dcId).status, 'Cancelled');
  assert.equal(tankOf(DB, 5).current_mt, stock);
});

test('every sales document refuses bad rates, quantities, dates and mixed rates', async () => {
  const { DB } = await initializedEnv();
  const one = (over) => ({ items: [{ productId: 1, qty: 1, rate: 38500, ...over }] });
  const makers = [(o) => challan(DB, o), (o) => invoice(DB, o)];
  makers.forEach((make) => {
    assert.throws(() => make(one({ rate: 0 })), /rate above/);
    assert.throws(() => make(one({ rate: -5 })), /rate above/);
    assert.throws(() => make(one({ qty: -1 })), /quantity above/);
    assert.throws(() => make({ items: [{ productId: 1, qty: 1, rate: 100 }, { productId: 1, qty: 1, rate: 200 }] }), /different rates/);
  });
  assert.throws(() => challan(DB, { dcDate: '' }), /challan date/);
  assert.throws(() => challan(DB, { dcDate: '2026-02-31' }), /challan date/);
  assert.throws(() => invoice(DB, { dueDate: plantDate(-1) }), /before the invoice date/);
  assert.throws(() => challan(DB, { dcDate: plantDate(3) }), /future date/);
});

test('customers: due on receipt is kept, duplicates and wrong-state GSTINs are refused', async () => {
  const { DB } = await initializedEnv();
  const { customerId } = DB.saveCustomer({ name: 'Cash buyer', state: 'Gujarat', gstin: '24AABCC1111C1Z1', termsDays: 0 });
  assert.equal(DB.getSalesContext().customers.find((c) => c.id === customerId).terms_days, 0);
  assert.throws(() => DB.saveCustomer({ name: 'Other name', state: 'Gujarat', gstin: '24aabcc1111c1z1' }), /already in the customer list/);
  assert.throws(() => DB.saveCustomer({ name: 'cash BUYER', state: 'Gujarat' }), /already in the customer list/);
  assert.throws(() => DB.saveCustomer({ name: 'Mixed up', state: 'Uttar Pradesh', gstin: '24AABCC2222C1Z1' }), /does not belong/);
});

// ---------------------------------------------------------------- Money

test('money adds up to the paisa', async () => {
  const { DB } = await initializedEnv();
  // Half a paisa rounds up even when the computer stores it slightly low.
  const t = DB.computeTotals([{ qty: 1, rate: 57766.5 }], 'Gujarat');
  assert.equal(t.igst, 10397.97);
  assert.equal(DB.computeTotals([{ qty: 1, rate: 100.05 }], 'Uttar Pradesh').cgst, 9);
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

test('the cost of a receipt is plain numbers, kept to the paisa', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const grn = receipt(DB);
  const saved = (id) => {
    const g = snapshotOf(env).tables.goods_receipts.find((x) => x.id === id);
    return [g.rate, g.freight, g.non_claimable_tax];
  };
  const bad = [{ rate: 'Infinity' }, { rate: 'abc' }, { rate: 1e308 }, { freight: 'abc' }, { tax: 'Infinity' }, { freight: 1e308, tax: 1e308 }];
  for (const over of bad) {
    assert.throws(() => receipt(DB, over), /must be a number|can be at most/, JSON.stringify(over));
    assert.throws(() => DB.correctReceiptCosts(grn.grnId, { rate: 200, ...over }), /must be a number|can be at most/, JSON.stringify(over));
  }
  assert.deepEqual(saved(grn.grnId), [200, 0, 0], 'nothing was saved');
  assert.deepEqual(saved(receipt(DB, { rate: 180.126, freight: '', tax: null }).grnId), [180.13, 0, 0]);
  DB.correctReceiptCosts(grn.grnId, { rate: '190.004', freight: '10.555' });
  assert.deepEqual(saved(grn.grnId), [190, 10.56, 0]);
});

test('the cost of a receipt can be corrected until some of its lot is used', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const grn = receipt(DB);
  const costs = () => {
    const { tables } = snapshotOf(env);
    const g = tables.goods_receipts.find((x) => x.id === grn.grnId);
    return [g.rate, g.freight, g.non_claimable_tax, g.landed_cost_per_unit, tables.raw_material_lots.find((l) => l.lot_no === grn.lotNo).landed_rate];
  };
  const listed = () => DB.getGrnContext().costReceipts.some((g) => g.id === grn.grnId);

  DB.correctReceiptCosts(grn.grnId, { rate: 180, freight: 400, tax: 100 }); // still under QC
  assert.deepEqual(costs(), [180, 400, 100, 185, 185]);
  approve(DB, grn.qcRequestId);
  for (let i = 0; i < 6; i += 1) receipt(DB);
  assert.ok(listed(), 'also when it is not among the last five');
  DB.correctReceiptCosts(grn.grnId, { rate: 190, freight: 0, tax: 0 });
  assert.deepEqual(costs(), [190, 0, 0, 190, 190]);
  for (const [bad, message] of [[{ rate: 0 }, /rate/], [{ rate: '' }, /rate/], [{ rate: -5 }, /rate/], [{ rate: 5, freight: -1 }, /negative/], [{ rate: 5, tax: -1 }, /negative/]]) {
    assert.throws(() => DB.correctReceiptCosts(grn.grnId, bad), message);
  }

  const outputTankId = DB.getInventory().tanks.find((t) => t.category === 'finished_emulsion').id;
  batch(DB, { line: 'Line 1', grade: 'RS', outputTankId, items: [{ material: 'Latex', qty: 1, unit: 'kg', lotNo: grn.lotNo }] });
  assert.ok(!listed());
  assert.throws(() => DB.correctReceiptCosts(grn.grnId, { rate: 150 }), /no longer be changed/);
  assert.deepEqual(costs(), [190, 0, 0, 190, 190]);

  const draft = receipt(DB, { isConfirm: false });
  const refused = receipt(DB);
  DB.decideQc({ role: 'QC', requestId: refused.qcRequestId, decision: 'Rejected', remarks: 'x', fileName: 'y.pdf' });
  for (const id of [draft.grnId, refused.grnId, 999999]) assert.throws(() => DB.correctReceiptCosts(id, { rate: 150 }), /no longer be changed/);
});

// ---------------------------------------------------------------- Dashboards and roles
