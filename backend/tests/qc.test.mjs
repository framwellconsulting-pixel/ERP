import test from 'node:test';
import assert from 'node:assert/strict';
import { rows } from '../storage/db.js';
import { initializedEnv, plantDate, snapshotOf, saveSnapshot } from './helpers/env.mjs';

const tank = (DB, id) => DB.getDashboardData('today').tanks.find((t) => t.id === id).current_mt;
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
const requestOf = (DB, kind, id) => DB.getQcRequests()[kind].find((r) => r.id === id);
// MT held in a tank for items waiting for QC (not yet stock, but taking space).
const heldIn = (DB, tankId) => {
  const batches = DB.getQcRequests().production.filter((r) => r.status === 'Pending' && !r.stock_posted && r.output_tank_id === tankId);
  const [{ q }] = rows("SELECT COALESCE(SUM(net_mt), 0) AS q FROM goods_receipts WHERE qc_result = 'Under QC' AND tank_id = ?", [tankId]);
  return q + batches.reduce((s, r) => s + r.finished_qty_mt, 0);
};
// The tank the server picked for a receipt.
const tankIdOf = (DB, { lotNo }) => {
  const { lots, tanks } = DB.getInventory();
  return tanks.find((t) => t.name === lots.find((l) => l.lot_no === lotNo).tank_name).id;
};
const freeIn = (DB, tankId) => {
  const t = DB.getDashboardData('today').tanks.find((x) => x.id === tankId);
  return t.capacity_mt - t.current_mt - heldIn(DB, tankId);
};
const accepted = (DB, material) => {
  const bom = DB.getBoms().find((b) => b.components.some((c) => c.material === material));
  return DB.planRequirements([{ bomId: bom.id, qty: 10 }]).find((r) => r.material === material).available;
};

// A bitumen receipt (spot purchase unless a PO line is given), sent to QC.
function receipt(DB, overrides = {}) {
  return DB.saveReceipt({
    isConfirm: true, grnNo: DB.getGrnContext().nextGrnNo, lotNo: `LOT-BIT-T-${Math.random().toString(36).slice(2, 7)}`,
    material: 'Bitumen', supplierId: 2, challanNo: 'CH-T', vehicleNo: 'MH-12-T', challanQty: 5, grossKg: 17400,
    tareKg: 12400, rate: 48000, freight: 0, tax: 0, remarks: '',
    ...overrides
  });
}

// A PMB batch submitted to QC. Water makes up the input, so any output size passes the "not more than went in" check.
function pmbBatch(DB, finishedQty = 5, overrides = {}) {
  const ctx = DB.getBatchContext('Line 2');
  return DB.saveBatch({
    isSubmit: true, batchNo: ctx.nextBatchNo, line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 1,
    bitumenTemp: 175, soapPh: 0, blendTemp: 182, mixTime: 95, containers: [{ capacityKg: finishedQty * 100, count: 10 }], startTime: '', endTime: '', totalCost: 48500,
    costPerMt: 9700, yieldPct: 98, operatorName: 'A. Patel', remarks: '', bitumenLotNo: ctx.bitumenTankLots[1].lot_no,
    bitumenRate: 48500, bitumenCost: 48500, items: [{ material: 'Water', qty: finishedQty * 1000, unit: 'L' }], ...overrides
  });
}

test('the demo QC queue and stock agree: pending items are not in stock, decided items are', async () => {
  const { DB } = await initializedEnv();
  const counts = DB.qcPendingCounts();
  assert.ok(counts.purchase >= 1 && counts.production >= 1, 'something is waiting for QC today');
  const { purchase, production } = DB.getQcRequests();

  // Receipts: each QC decision matches the receipt and its lot; pending lots are not usable stock.
  purchase.forEach((r) => {
    const expected = { Pending: 'Under QC', Approved: 'Accepted', Rejected: 'Rejected' }[r.status];
    assert.equal(r.qc_result, expected, `${r.grn_no} is ${r.qc_result} but its QC request is ${r.status}`);
    if (r.status !== 'Pending') assert.ok(r.remarks && r.file_name && r.decided_by && r.decided_at, `${r.qc_no} has a full QC record`);
  });
  const pendingLots = purchase.filter((r) => r.status === 'Pending').map((r) => r.lot_no);
  const ctx = DB.getBatchContext('Line 1');
  Object.values(ctx.fifoRates).concat(Object.values(ctx.bitumenTankLots))
    .forEach((lot) => assert.ok(!pendingLots.includes(lot.lot_no), `${lot.lot_no} is under QC but offered to batches`));

  // Batches: Done = approved, QC fail = rejected, Under QC = pending.
  const batches = DB.getDashboardData('30days').batches;
  production.forEach((r) => {
    const b = batches.find((x) => x.id === r.ref_id) || DB.getBatchDetails(r.ref_id).batch;
    const expected = { Pending: 'Under QC', Approved: 'Done', Rejected: 'QC fail' }[r.status];
    assert.equal(b.status, expected, `${b.batch_no} is ${b.status} but its QC request is ${r.status}`);
  });
  assert.ok(production.some((r) => r.status === 'Rejected'), 'the history includes QC failures');

  // The production trend counts only output QC has passed.
  const today = plantDate();
  const data = DB.getDashboardData('today');
  const passedToday = data.filteredBatches.filter((b) => b.status === 'Done').reduce((s, b) => s + b.finished_qty_mt, 0);
  near(data.metrics.find((m) => m.metric_date === today).production_mt, Math.round(passedToday * 100) / 100);
});

test('without QC remarks and a QC file the item stays under QC and stock does not move', async () => {
  const { DB } = await initializedEnv();
  const before = tank(DB, 2);
  const { qcRequestId } = receipt(DB);

  assert.throws(() => DB.decideQc({ role: 'QC', requestId: qcRequestId, decision: 'Approved', remarks: '   ', fileName: 'qc.pdf' }), /remarks/);
  assert.throws(() => DB.decideQc({ role: 'QC', requestId: qcRequestId, decision: 'Approved', remarks: 'All good', fileName: '' }), /QC report file/);
  assert.throws(() => DB.decideQc({ role: 'QC', requestId: qcRequestId, decision: 'Rejected', remarks: '', fileName: '' }), /remarks/);

  const req = requestOf(DB, 'purchase', qcRequestId);
  assert.equal(req.status, 'Pending');
  assert.equal(req.qc_result, 'Under QC');
  near(tank(DB, 2), before);
});

test('approving a goods receipt adds stock, releases the lot, and receives the PO line', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const [po] = DB.createPurchaseOrders([{ material: 'Emulsifier', qty: 3000, rate: 185, supplierId: 4 }], {});
  const line = DB.getOpenPoItems().find((i) => i.po_no === po.poNo);
  const chem = tank(DB, 3);
  const stock = accepted(DB, 'Emulsifier');
  const pending = DB.qcPendingCounts().purchase;
  const grn = DB.saveReceipt({
    isConfirm: true, grnNo: DB.getGrnContext().nextGrnNo, lotNo: 'LOT-EMU-TEST', material: 'Emulsifier', supplierId: 4, challanNo: 'CH-E',
    vehicleNo: 'MH-14-E', challanQty: 1.5, grossKg: 13900, tareKg: 12400, rate: 185, freight: 0, tax: 0, remarks: '', poItemId: line.id
  });
  assert.equal(accepted(DB, 'Emulsifier'), stock, 'not usable while under QC');

  const result = DB.decideQc({ role: 'QC',
    requestId: grn.qcRequestId, decision: 'Approved', remarks: 'pH and amine value within spec', fileName: 'emulsifier_qc.pdf',
    fileType: 'application/pdf', fileSize: 20480, fileKey: 'qc-test-key', decidedBy: 'S. Kulkarni'
  });
  assert.equal(result.status, 'Approved');
  near(tank(DB, 3), chem + 1.5);
  near(accepted(DB, 'Emulsifier'), stock + 1500);

  const order = DB.getPurchaseOrders().find((p) => p.po_no === po.poNo);
  assert.equal(order.items[0].received_qty, 1500);
  assert.equal(order.status, 'Partially received');

  // The decision, remarks and file reference are kept, and survive a reload.
  const reloaded = await initializedEnv(env.file);
  const saved = requestOf(reloaded.DB, 'purchase', grn.qcRequestId);
  assert.equal(saved.status, 'Approved');
  assert.equal(saved.remarks, 'pH and amine value within spec');
  assert.equal(saved.file_name, 'emulsifier_qc.pdf');
  assert.equal(saved.file_key, 'qc-test-key');
  assert.equal(saved.decided_by, 'S. Kulkarni');
  assert.equal(reloaded.DB.qcPendingCounts().purchase, pending);

  assert.throws(() => reloaded.DB.decideQc({ role: 'QC', requestId: grn.qcRequestId, decision: 'Rejected', remarks: 'x', fileName: 'y' }), /already been approved/);
});

test('rejecting keeps stock out: receipts are not added and batches are marked QC fail', async () => {
  const { DB } = await initializedEnv();
  const pending = DB.qcPendingCounts().total;
  const grn = receipt(DB);
  const batch = pmbBatch(DB);
  const bitumenTank = tankIdOf(DB, grn);
  const bitumen = tank(DB, bitumenTank);
  const pmb = tank(DB, 6);

  DB.decideQc({ role: 'QC', requestId: grn.qcRequestId, decision: 'Rejected', remarks: 'Penetration 79 dmm, off spec', fileName: 'reject.pdf' });
  DB.decideQc({ role: 'QC', requestId: batch.qcRequestId, decision: 'Rejected', remarks: 'Elastic recovery 58%, below 70%', fileName: 'pmb40.pdf' });

  near(tank(DB, bitumenTank), bitumen);
  near(tank(DB, 6), pmb);
  assert.equal(requestOf(DB, 'purchase', grn.qcRequestId).qc_result, 'Rejected');
  const b = DB.getBatchDetails(batch.batchId).batch;
  assert.equal(b.status, 'QC fail');
  assert.equal(b.qc_status, 'Fail');
  assert.equal(DB.qcPendingCounts().total, pending);
});

test('approving a batch adds its finished output to the output tank', async () => {
  const { DB } = await initializedEnv();
  const batch = pmbBatch(DB, 5);
  const pmb = tank(DB, 6);
  DB.decideQc({ role: 'QC', requestId: batch.qcRequestId, decision: 'Approved', remarks: 'Softening point 62 °C', fileName: 'pmb40.pdf' });
  near(tank(DB, 6), pmb + 5);
  const b = DB.getBatchDetails(batch.batchId).batch;
  assert.equal(b.status, 'Done');
  assert.equal(b.qc_status, 'Pass');
});

test('a submitted batch always goes to QC, whatever status the form sends; drafts do not', async () => {
  const { DB } = await initializedEnv();
  const pending = DB.qcPendingCounts().production;
  const emulsion = tank(DB, 5);
  const base = {
    line: 'Line 1', grade: 'SS', outputTankId: 5, bitumenTankId: 1, bitumenQty: 2, bitumenTemp: 140, soapPh: 2.4,
    blendTemp: 0, mixTime: 0, containers: [{ capacityKg: 1000, count: 3 }], startTime: '', endTime: '', qcStatus: 'Pass', totalCost: 97000,
    costPerMt: 32333, yieldPct: 98, operatorName: 'R. Sharma', remarks: '', status: 'Done',
    bitumenLotNo: DB.getBatchContext('Line 1').bitumenTankLots[1].lot_no, bitumenRate: 48500, bitumenCost: 97000, items: [{ material: 'Water', qty: 1200, unit: 'L' }]
  };
  const draft = DB.saveBatch({ ...base, isSubmit: false, batchNo: DB.getBatchContext('Line 1').nextBatchNo });
  assert.equal(draft.qcRequestId, null);
  assert.equal(DB.getBatchDetails(draft.batchId).batch.status, 'Draft');
  assert.equal(DB.qcPendingCounts().production, pending);

  const submitted = DB.saveBatch({ ...base, isSubmit: true, draftId: draft.batchId, batchNo: 'ignored' });
  const b = DB.getBatchDetails(submitted.batchId).batch;
  assert.equal(b.status, 'Under QC');
  assert.equal(b.qc_status, 'Pending');
  assert.equal(DB.qcPendingCounts().production, pending + 1);
  near(tank(DB, 5), emulsion);
});

test('material waiting for QC holds its tank space, so receipts cannot overbook a tank', async () => {
  const { DB } = await initializedEnv();
  const load = (mt) => ({ grossKg: 12400 + Math.round(mt * 1000) });
  // Fill both bitumen tanks up to 2 MT below their free space with receipts that are still under QC.
  const fills = [1, 2].map((id) => ({ id, mt: Math.floor((freeIn(DB, id) - 2) * 1000) / 1000, before: tank(DB, id) })).sort((a, b) => b.mt - a.mt);
  fills.forEach((f) => { f.grn = receipt(DB, load(f.mt)); });
  assert.deepEqual(fills.map((f) => tankIdOf(DB, f.grn)), fills.map((f) => f.id));
  fills.forEach((f) => near(tank(DB, f.id), f.before, 'not stock yet'));
  assert.throws(() => receipt(DB, load(15)), /^Error: No tank has room for this load\. .+ has only 2\.0 MT free \([\d.]+ MT is held for items waiting for QC\); 15\.00 MT is needed\.$/);

  // Rejecting frees the space again; approving turns it into stock.
  const [first] = fills;
  DB.decideQc({ role: 'QC', requestId: first.grn.qcRequestId, decision: 'Rejected', remarks: 'Off spec', fileName: 'a.pdf' });
  const second = receipt(DB, load(first.mt));
  assert.equal(tankIdOf(DB, second), first.id);
  DB.decideQc({ role: 'QC', requestId: second.qcRequestId, decision: 'Approved', remarks: 'OK', fileName: 'b.pdf' });
  near(tank(DB, first.id), first.before + first.mt);
  assert.throws(() => receipt(DB, load(15)), /only 2\.0 MT free/);
});

test('a batch waiting for QC holds space in its output tank', async () => {
  const { DB } = await initializedEnv();
  pmbBatch(DB, 4); // 4 MT more waiting for QC in the PMB tank
  const held = heldIn(DB, 6);
  const free = freeIn(DB, 6);
  const tooMuch = Math.ceil(free) + 1;
  assert.throws(() => pmbBatch(DB, tooMuch), new RegExp(`only ${free.toFixed(1).replace('.', '\\.')} MT free \\(${held.toFixed(1).replace('.', '\\.')} MT is held`));
  pmbBatch(DB, Math.floor(free));
});

test('the database itself refuses decisions from anyone but QC or a manager', async () => {
  const { DB } = await initializedEnv();
  const grn = receipt(DB);
  for (const role of [undefined, 'Operator', 'Gatekeeper', 'Accountant', '']) {
    assert.throws(() => DB.decideQc({ role, requestId: grn.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'f.pdf' }), /Only QC staff or a manager/);
  }
  DB.decideQc({ role: 'Manager', requestId: grn.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'f.pdf' });
  DB.decideQc({ role: 'Owner', requestId: receipt(DB).qcRequestId, decision: 'Rejected', remarks: 'ok', fileName: 'f.pdf' });
});

// A saved database from the old flow: a receipt on "Hold" (no lot yet) and an "In progress" batch whose
// 8 MT output was already put into the PMB tank before QC.
async function withLegacyItems() {
  const env = await initializedEnv();
  const snap = snapshotOf(env);
  const { goods_receipts: grns, production_batches: batches, tanks } = snap.tables;
  const nextId = (list) => Math.max(...list.map((r) => r.id)) + 1;
  grns.push({ ...grns[grns.length - 1], id: nextId(grns), grn_no: 'GRN-2026-LEGACY', lot_no: 'LOT-BIT-LEGACY', material: 'Bitumen', net_mt: 10,
    gross_kg: 22400, tare_kg: 12400, qc_result: 'Hold', tank_id: 2, po_item_id: null, status: 'Confirmed', remarks: 'Viscosity re-test pending' });
  batches.push({ ...batches[batches.length - 1], id: nextId(batches), batch_no: 'B-2026-LEGACY', line: 'Line 2', grade: 'PMB 70', output_tank_id: 6,
    finished_qty_mt: 8, status: 'In progress', qc_status: 'Pending' });
  tanks.find((t) => t.id === 6).current_mt += 8;
  saveSnapshot(env, snap);
  return initializedEnv(env.file);
}

test('old-flow items join the queue: a "Hold" receipt and an "In progress" batch whose output is already in stock', async () => {
  const { DB } = await withLegacyItems();
  const hold = DB.getQcRequests().purchase.find((r) => r.grn_no === 'GRN-2026-LEGACY');
  assert.equal(hold.status, 'Pending');
  assert.equal(hold.qc_result, 'Under QC');

  // The held receipt never had a lot: approving creates one, so the stock is traceable and usable in batches.
  const bit2 = tank(DB, 2);
  const stock = accepted(DB, 'Bitumen');
  DB.decideQc({ role: 'QC', requestId: hold.id, decision: 'Approved', remarks: 'Viscosity re-test passed', fileName: 'retest.pdf' });
  near(tank(DB, 2), bit2 + 10);
  near(accepted(DB, 'Bitumen'), stock + 10);
  assert.ok(DB.getGrnContext().recentReceipts.some((r) => r.grn_no === 'GRN-2026-LEGACY' && r.qc_result === 'Accepted'));

  // The "In progress" batch's 8 MT is already in the PMB tank and must not be added twice.
  const legacy = DB.getQcRequests().production.find((r) => r.batch_no === 'B-2026-LEGACY');
  assert.equal(legacy.stock_posted, 1);
  const pmb = tank(DB, 6);
  DB.decideQc({ role: 'QC', requestId: legacy.id, decision: 'Approved', remarks: 'Pass', fileName: 'pmb70.pdf' });
  near(tank(DB, 6), pmb);
  assert.equal(DB.getBatchDetails(legacy.ref_id).batch.status, 'Done');
});

test('rejecting an old-flow batch takes its output back out, but not if it has already been sold', async () => {
  const { DB } = await withLegacyItems();
  const legacy = DB.getQcRequests().production.find((r) => r.batch_no === 'B-2026-LEGACY');
  // Sell the PMB tank down to 4 MT, less than the batch's 8 MT.
  const sell = Math.round((tank(DB, 6) - 4) * 100) / 100;
  DB.createInvoice({ customerId: 2, invoiceDate: plantDate(), dueDate: plantDate(), items: [{ productId: 5, qty: sell, rate: 62000 }], issue: true });
  assert.throws(() => DB.decideQc({ role: 'QC', requestId: legacy.id, decision: 'Rejected', remarks: 'Fail', fileName: 'f.pdf' }), /sales return/);
  assert.equal(DB.getBatchDetails(legacy.ref_id).batch.status, 'Under QC');

  const fresh = (await withLegacyItems()).DB;
  const req = fresh.getQcRequests().production.find((r) => r.batch_no === 'B-2026-LEGACY');
  const before = tank(fresh, 6);
  fresh.decideQc({ role: 'QC', requestId: req.id, decision: 'Rejected', remarks: 'Fail', fileName: 'f.pdf' });
  near(tank(fresh, 6), before - 8);
  assert.equal(fresh.getBatchDetails(req.ref_id).batch.status, 'QC fail');
});

test('PO lines show what is under QC, and over-deliveries are recorded after an earlier receipt closed the PO', async () => {
  const { DB } = await initializedEnv();
  // Every open PO line reports exactly the receipts against it that are still under QC.
  const pendingByLine = {};
  DB.getQcRequests().purchase.filter((r) => r.status === 'Pending' && r.po_no).forEach((r) => {
    const line = DB.getOpenPoItems().find((i) => i.po_no === r.po_no && i.material === r.material);
    pendingByLine[line.id] = (pendingByLine[line.id] || 0) + r.qty;
  });
  DB.getOpenPoItems().forEach((i) => near(i.under_qc_qty, pendingByLine[i.id] || 0, `${i.po_no} ${i.material}`));

  const [po] = DB.createPurchaseOrders([{ material: 'Bitumen', qty: 10, rate: 48000, supplierId: 1 }], {});
  const line = DB.getOpenPoItems().find((i) => i.po_no === po.poNo);
  const a = receipt(DB, { supplierId: 1, grossKg: 22400, poItemId: line.id }); // 10 MT
  const b = receipt(DB, { supplierId: 1, grossKg: 14400, poItemId: line.id }); // 2 MT more than ordered
  assert.equal(DB.getOpenPoItems().find((i) => i.id === line.id).under_qc_qty, 12);
  DB.decideQc({ role: 'QC', requestId: a.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  DB.decideQc({ role: 'QC', requestId: b.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'b.pdf' });
  const closed = DB.getPurchaseOrders().find((p) => p.po_no === po.poNo);
  assert.equal(closed.status, 'Received');
  assert.equal(closed.items[0].received_qty, 12);
});

test('a decision is refused if the receipt or batch is no longer waiting for QC', async () => {
  const env = await initializedEnv();
  const grn = receipt(env.DB);
  // Simulate an inconsistent store: the receipt was settled outside the QC queue.
  const snap = snapshotOf(env);
  const refId = snap.tables.qc_requests.find((q) => q.id === grn.qcRequestId).ref_id;
  snap.tables.goods_receipts.find((g) => g.id === refId).qc_result = 'Accepted';
  saveSnapshot(env, snap);
  const reloaded = await initializedEnv(env.file);
  assert.throws(() => reloaded.DB.decideQc({ role: 'QC', requestId: grn.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'f.pdf' }), /no longer waiting for QC/);
});

test('sales explain when finished stock is only waiting for QC', async () => {
  const { DB } = await initializedEnv();
  pmbBatch(DB, 3);
  const waiting = DB.getQcRequests().production.filter((r) => r.status === 'Pending' && r.output_tank_id === 6).reduce((s, r) => s + r.finished_qty_mt, 0);
  assert.throws(() => DB.createInvoice({
    customerId: 2, invoiceDate: plantDate(), dueDate: plantDate(), items: [{ productId: 4, qty: tank(DB, 6) + 1, rate: 64000 }], issue: true
  }), new RegExp(`Another ${waiting.toFixed(2).replace('.', '\\.')} MT is waiting for QC approval`));
});

test('a purchase order with a receipt under QC cannot be cancelled', async () => {
  const { DB } = await initializedEnv();
  const [po] = DB.createPurchaseOrders([{ material: 'Bitumen', qty: 5, rate: 48000, supplierId: 1 }], {});
  const line = DB.getOpenPoItems().find((i) => i.po_no === po.poNo);
  receipt(DB, { supplierId: 1, poItemId: line.id });
  assert.equal(DB.getPurchaseOrders().find((p) => p.po_no === po.poNo).status, 'Open');
  assert.throws(() => DB.cancelPurchaseOrder(po.poId), /under QC/);
});

test('an older database without the QC table gets its "Under QC" items back in the queue', async () => {
  const env = await initializedEnv();
  const pending = env.DB.qcPendingCounts().total;
  const snapshot = snapshotOf(env);
  delete snapshot.tables.qc_requests;
  saveSnapshot(env, snapshot);

  const upgraded = await initializedEnv(env.file);
  assert.equal(upgraded.DB.qcPendingCounts().total, pending);
});

test('inventory goes up on approval only: pending and rejected receipts stay out', async () => {
  const { DB } = await initializedEnv();
  const bitumen = () => DB.getInventory().materials.find((m) => m.material === 'Bitumen');
  const total = (field) => DB.getInventory().tanks.filter((t) => t.category === 'bitumen').reduce((s, t) => s + t[field], 0);
  const start = { stock: bitumen().available, qc: bitumen().underQc, tank: total('current_mt'), held: total('under_qc_mt') };
  const lotOf = (id) => DB.getInventory().lots.find((l) => l.lot_no === requestOf(DB, 'purchase', id).lot_no);

  const good = receipt(DB); // 5 MT
  const bad = receipt(DB); // 5 MT
  near(bitumen().available, start.stock, 'pending is not stock');
  near(bitumen().underQc, start.qc + 10);
  near(total('under_qc_mt'), start.held + 10);

  DB.decideQc({ role: 'QC', requestId: bad.qcRequestId, decision: 'Rejected', remarks: 'Off spec', fileName: 'r.pdf' });
  near(bitumen().available, start.stock, 'rejected is not stock');
  near(total('current_mt'), start.tank, 'rejected material never enters the tank');
  assert.equal(lotOf(bad.qcRequestId).qc_status, 'Rejected');

  DB.decideQc({ role: 'QC', requestId: good.qcRequestId, decision: 'Approved', remarks: 'In spec', fileName: 'a.pdf' });
  near(bitumen().available, start.stock + 5);
  near(total('current_mt'), start.tank + 5);
  near(bitumen().underQc, start.qc);
  assert.equal(lotOf(good.qcRequestId).qc_status, 'Accepted');
});
