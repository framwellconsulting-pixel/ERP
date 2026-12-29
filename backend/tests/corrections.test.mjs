// The Manager or the Owner takes an entry back from QC, corrects it and sends it again: stock, numbers, days and who may.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run, exec } from '../storage/db.js';
import { initializedEnv, plantDate, snapshotOf } from './helpers/env.mjs';

const near = (a, b, what = '') => assert.ok(Math.abs(a - b) < 1e-9, `${what} expected ${b}, got ${a}`);
const one = (sql, ...params) => rows(sql, params)[0];
const batchRow = (id) => one('SELECT * FROM production_batches WHERE id = ?', id);
const grnRow = (id) => one('SELECT * FROM goods_receipts WHERE id = ?', id);
const lotRow = (no) => one('SELECT * FROM raw_material_lots WHERE lot_no = ?', no);
const here = { use() {} };
const all = () => snapshotOf(here).tables;
const decide = (DB, requestId, decision = 'Approved') => DB.decideQc({ role: 'QC', requestId, decision, remarks: 'ok', fileName: 'a.pdf' });
const lotsAndTanks = () => ({
  lots: Object.fromEntries(rows('SELECT lot_no, remaining_qty FROM raw_material_lots').map((l) => [l.lot_no, l.remaining_qty])),
  tanks: Object.fromEntries(rows('SELECT name, current_mt FROM tanks').map((t) => [t.name, t.current_mt]))
});
const sameStock = (now, then) => ['lots', 'tanks'].forEach((k) => {
  assert.deepEqual(Object.keys(now[k]), Object.keys(then[k]));
  Object.entries(then[k]).forEach(([key, qty]) => near(now[k][key], qty, key));
});
// Every raw material tank holds what is left of its accepted lots.
const tanksAgree = () => rows("SELECT * FROM tanks WHERE category IN ('bitumen', 'chemical', 'polymer', 'diesel')").forEach((t) => {
  const { mt } = one("SELECT COALESCE(SUM(CASE WHEN unit = 'MT' THEN remaining_qty ELSE remaining_qty / 1000 END), 0) AS mt FROM raw_material_lots WHERE tank_id = ? AND qc_status = 'Accepted'", t.id);
  assert.ok(Math.abs(t.current_mt - mt) < 1e-6, `${t.name}: tank ${t.current_mt}, lots ${mt}`);
});
const batch = (DB, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 2, bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90,
  containers: [{ capacityKg: 200, count: 5 }], startTime: '', endTime: '', totalCost: 0, costPerMt: 0, remarks: '', bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0,
  items: [{ material: 'Polymer', qty: 60, unit: 'kg' }], operatorName: 'A. Patel', role: 'Operator', ...over
});
const receipt = (DB, over = {}) => DB.saveReceipt({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, remarks: '', receivedBy: 'G. Pawar', role: 'Gatekeeper', ...over
});
const boss = { role: 'Manager', operatorName: 'V. Deshmukh', receivedBy: 'V. Deshmukh' };
const lotsOf = (tankId) => rows("SELECT * FROM raw_material_lots WHERE material = 'Bitumen' AND tank_id = ? AND qc_status = 'Accepted' AND remaining_qty > 0 ORDER BY received_at, id", [tankId]);
const polymerLots = () => rows("SELECT * FROM raw_material_lots WHERE material = 'Polymer' AND qc_status = 'Accepted' AND remaining_qty > 0 ORDER BY received_at, id");

// Splits the oldest lots, so that a small batch draws from several of them; the tank does not change.
function splitLots(tankId, sizes) {
  [[lotsOf(tankId)[0], sizes.bitumen], [polymerLots()[0], sizes.polymer]].forEach(([lot, parts]) => parts.forEach((qty, i) => {
    run('UPDATE raw_material_lots SET remaining_qty = remaining_qty - ?, received_qty = received_qty - ? WHERE id = ?', [qty, qty, lot.id]);
    run(`INSERT INTO raw_material_lots (lot_no, material, supplier_id, tank_id, received_qty, remaining_qty, unit, landed_rate, received_at, qc_status)
      VALUES (?,?,?,?,?,?,?,?,'2020-01-0${i + 1} 08:00','Accepted')`, [`${lot.lot_no}-S${i}`, lot.material, lot.supplier_id, lot.tank_id, qty, qty, lot.unit, lot.landed_rate + i]);
  }));
}

test('a batch from several lots gives every lot and tank back exactly what it took, also when others used them meanwhile', async () => {
  const { DB } = await initializedEnv();
  splitLots(1, { bitumen: [0.333333, 0.700001], polymer: [20.123456, 11.000049] });
  tanksAgree();
  const start = lotsAndTanks();
  const items = [{ material: 'Polymer', qty: 45.678912, unit: 'kg' }, { material: 'Water', qty: 100, unit: 'L' }];
  const first = batch(DB, { bitumenQty: 1.876543, items });
  const { materials } = DB.getBatchDetails(first.batchId);
  assert.ok(materials.filter((m) => m.material === 'Bitumen').length === 3 && materials.filter((m) => m.material === 'Polymer').length === 3, 'three lots each');

  // Taken back at once: everything as before.
  DB.reopenBatch(first.batchId, 'V. Deshmukh');
  sameStock(lotsAndTanks(), start);
  tanksAgree();
  const form = DB.getBatchContext('Line 2', first.batchId);
  assert.deepEqual(form.draftMaterials.map((m) => [m.material, m.qty]).sort(), [['Polymer', 45.678912], ['Water', 100]], 'one row for each material, as typed');
  assert.equal(form.draft.bitumen_qty_mt, 1.876543);
  assert.deepEqual(form.draftContainers.map((c) => [c.capacityKg, c.count]), [[200, 5]]);

  // Another batch draws from the same lots, then the first one is taken back.
  batch(DB, { ...boss, draftId: first.batchId, bitumenQty: 1.876543, items });
  const other = batch(DB, { bitumenQty: 3.3, items: [{ material: 'Polymer', qty: 333.33333, unit: 'kg' }] });
  DB.reopenBatch(first.batchId, 'V. Deshmukh');
  tanksAgree();
  DB.reopenBatch(other.batchId, 'V. Deshmukh');
  sameStock(lotsAndTanks(), start);
  assert.ok(rows('SELECT * FROM raw_material_lots').every((l) => l.remaining_qty <= l.received_qty + 1e-9));

  // Corrected and approved: only the corrected quantities are gone.
  const again = batch(DB, { ...boss, draftId: first.batchId, bitumenQty: 1.5, items: [] });
  decide(DB, again.qcRequestId);
  near(DB.getInventory().tanks.find((t) => t.id === 1).current_mt, Object.values(start.tanks)[0] - 1.5);
  near(one('SELECT current_mt AS x FROM tanks WHERE id = 6').x, start.tanks[one('SELECT name FROM tanks WHERE id = 6').name] + 1);
  tanksAgree();
});

test('a batch from before the exact quantities were kept: lots and tanks still agree, or it is refused', async () => {
  const { DB } = await initializedEnv();
  splitLots(1, { bitumen: [0.3333333, 0.7000013], polymer: [20.1234567] });
  const start = lotsAndTanks();
  const forget = (id) => run('UPDATE batch_materials SET drawn_qty = NULL WHERE batch_id = ?', [id]);
  const old = batch(DB, { bitumenQty: 1.8765432, items: [{ material: 'Polymer', qty: 45.6789123, unit: 'kg' }] });
  forget(old.batchId);
  DB.reopenBatch(old.batchId, 'V. Deshmukh');
  tanksAgree();
  const now = lotsAndTanks();
  Object.entries(start.lots).forEach(([lot, qty]) => assert.ok(Math.abs(now.lots[lot] - qty) < 1e-4, lot));
  assert.ok(rows('SELECT * FROM raw_material_lots').every((l) => l.remaining_qty <= l.received_qty), 'no lot holds more than arrived');

  // Every batch of the sample history that waits for QC.
  rows("SELECT id FROM production_batches WHERE status = 'Under QC'").forEach(({ id }) => { forget(id); DB.reopenBatch(id, 'V. Deshmukh'); });
  tanksAgree();

  const spoil = [
    (id) => run("UPDATE batch_materials SET lot_no = 'Auto' WHERE batch_id = ? AND material = 'Polymer'", [id]),
    (id) => run('DELETE FROM batch_materials WHERE batch_id = ?', [id]),
    (id) => run("UPDATE batch_materials SET qty = qty * 2 WHERE batch_id = ? AND material = 'Bitumen'", [id]),
    (id) => run("UPDATE batch_materials SET qty = 1000000 WHERE batch_id = ? AND material = 'Polymer'", [id])
  ];
  spoil.forEach((change) => {
    const { batchId } = batch(DB);
    forget(batchId);
    change(batchId);
    const before = all();
    assert.throws(() => DB.reopenBatch(batchId, 'V. Deshmukh'), /does not say exactly which lots/);
    assert.deepEqual(all(), before, 'nothing changed');
  });
});

test('an edit is refused when QC decided, when the output is already in the tank, when the tank is full, and on a draft', async () => {
  const { DB } = await initializedEnv();
  const refused = (action, message) => {
    const before = all();
    assert.throws(action, message);
    assert.deepEqual(all(), before, 'nothing changed');
  };
  for (const decision of ['Approved', 'Rejected']) {
    const b = batch(DB, { bitumenQty: 1.2 });
    const g = receipt(DB);
    decide(DB, b.qcRequestId, decision);
    decide(DB, g.qcRequestId, decision);
    refused(() => DB.reopenBatch(b.batchId, 'X'), /QC has already decided on B-/);
    refused(() => DB.reopenReceipt(g.grnId, 'X'), /QC has already decided on GRN-/);
  }
  const posted = batch(DB);
  run('UPDATE qc_requests SET stock_posted = 1 WHERE id = ?', [posted.qcRequestId]);
  refused(() => DB.reopenBatch(posted.batchId, 'X'), /already in the tank, so it cannot be edited/);

  // The space the batch made is promised to a load that waits for QC.
  const full = batch(DB, { bitumenQty: 2 });
  run('UPDATE tanks SET current_mt = capacity_mt - 1 WHERE id = 1');
  refused(() => DB.reopenBatch(full.batchId, 'X'), /its raw material has to go back first\. .+ has only 1\.0 MT free.*; 2\.00 MT is needed/);
  run('UPDATE tanks SET current_mt = capacity_mt - 5 WHERE id = 1');
  run("UPDATE goods_receipts SET tank_id = 1, net_mt = 4 WHERE id = ?", [receipt(DB).grnId]);
  refused(() => DB.reopenBatch(full.batchId, 'X'), /MT is held for items waiting for QC/);

  const draft = batch(DB, { isSubmit: false });
  const draftGrn = receipt(DB, { isConfirm: false });
  refused(() => DB.reopenBatch(draft.batchId, 'X'), /already open as a draft/);
  refused(() => DB.reopenReceipt(draftGrn.grnId, 'X'), /already open as a draft/);
  for (const id of [999999, '__proto__', null]) {
    refused(() => DB.reopenBatch(id, 'X'), /no longer exists/);
    refused(() => DB.reopenReceipt(id, 'X'), /no longer exists/);
  }
});

test('an edit and a QC decision, or two edits: one wins', async () => {
  const { DB } = await initializedEnv();
  const b = batch(DB);
  const g = receipt(DB);
  DB.reopenBatch(b.batchId, 'V. Deshmukh');
  DB.reopenReceipt(g.grnId, 'V. Deshmukh');
  for (const id of [b.qcRequestId, g.qcRequestId]) assert.throws(() => decide(DB, id), /taken back to correct it/);
  assert.throws(() => DB.reopenBatch(b.batchId, 'Owner'), /already open as a draft/);
  assert.throws(() => DB.reopenReceipt(g.grnId, 'Owner'), /already open as a draft/);
  // Sent again: the old request, on a page that is still open, cannot decide on the new entry.
  const again = batch(DB, { ...boss, draftId: b.batchId });
  assert.notEqual(again.qcRequestId, b.qcRequestId);
  assert.throws(() => decide(DB, b.qcRequestId), /taken back to correct it/);
  assert.throws(() => batch(DB, { ...boss, draftId: b.batchId }), /already been submitted/);
  decide(DB, again.qcRequestId);
  assert.equal(batchRow(b.batchId).status, 'Done');
});

test('a corrected batch keeps its number, day and operator, and counts nowhere until it is sent again', async () => {
  const { DB } = await initializedEnv();
  const { batchId, batchNo } = batch(DB);
  const day = plantDate(-2);
  run('UPDATE production_batches SET created_at = ? WHERE id = ?', [`${day} 11:30`, batchId]);
  const inReport = () => DB.getDailyReport(day).batches.some((b) => b.batch_no === batchNo);
  const inOverview = () => DB.getDashboardData('7days').filteredBatches.some((b) => b.id === batchId);
  assert.ok(inReport() && inOverview());

  DB.reopenBatch(batchId, 'V. Deshmukh');
  assert.ok(!inReport() && !inOverview());
  assert.deepEqual(DB.getDailyReport(day).correcting, [batchNo]);
  assert.deepEqual(DB.getDailyReport().correcting, []);
  assert.ok(!DB.getDashboardData('today').drafts.some((d) => d.id === batchId), 'the line is not running it');
  assert.deepEqual(DB.getDashboardData('today').correcting.production.map((x) => [x.id, x.no, x.line, x.day, x.reopened_by]), [[batchId, batchNo, 'Line 2', day, 'V. Deshmukh']]);
  batch(DB, { ...boss, draftId: batchId, isSubmit: false, remarks: 'half way' });
  assert.equal(DB.beingCorrected().production.length, 1, 'still listed after saving it as a draft');

  const again = batch(DB, { ...boss, draftId: batchId, containers: [{ capacityKg: 200, count: 6 }] });
  const b = batchRow(batchId);
  assert.deepEqual([again.batchId, b.batch_no, b.created_at, b.operator_name, b.finished_qty_mt, b.reopened_by], [batchId, batchNo, `${day} 11:30`, 'A. Patel', 1.2, 'V. Deshmukh']);
  const request = DB.getQcRequests().production.filter((r) => r.ref_id === batchId);
  assert.deepEqual(request.map((r) => [r.status, r.requested_by, r.reopened_by, r.requested_at.slice(0, 10)]), [['Pending', 'A. Patel', 'V. Deshmukh', plantDate()]]);
  assert.ok(inReport() && inOverview() && DB.beingCorrected().production.length === 0);

  // An ordinary draft still counts on the day it is submitted.
  const plain = batch(DB, { isSubmit: false });
  run('UPDATE production_batches SET created_at = ? WHERE id = ?', [`${day} 09:00`, plain.batchId]);
  batch(DB, { draftId: plain.batchId });
  assert.equal(batchRow(plain.batchId).created_at.slice(0, 10), plantDate());
});

test('a corrected receipt keeps its number, lot, day, receiver, costs and purchase order line', async () => {
  const { DB } = await initializedEnv();
  const [{ poId }] = DB.createPurchaseOrders([{ material: 'Latex', qty: 100, rate: 187.5, supplierId: 5 }], {});
  const poItemId = DB.getOpenPoItems().find((i) => i.po_id === poId).id;
  const { grnId, grnNo, lotNo } = receipt(DB, { poItemId });
  DB.correctReceiptCosts(grnId, { rate: 191.25, freight: 120, tax: 30 });
  // As if it had arrived two days ago.
  const stamp = `${plantDate(-2)} 10:15`;
  const oldLot = lotNo.replace(/\d{6}-/, `${plantDate(-2).slice(2).replace(/-/g, '')}-`);
  run('UPDATE goods_receipts SET created_at = ?, lot_no = ? WHERE id = ?', [stamp, oldLot, grnId]);
  run('UPDATE raw_material_lots SET received_at = ?, lot_no = ? WHERE lot_no = ?', [stamp, oldLot, lotNo]);

  DB.reopenReceipt(grnId, 'V. Deshmukh');
  assert.equal(lotRow(oldLot), undefined);
  assert.equal(DB.getQcRequests().purchase.filter((r) => r.ref_id === grnId).length, 0);
  assert.deepEqual(DB.getDailyReport(plantDate(-2)).correcting, [grnNo]);
  assert.throws(() => DB.cancelPurchaseOrder(poId), /being corrected/);
  assert.ok(!DB.getGrnContext().costReceipts.some((g) => g.id === grnId));

  // Meanwhile another load completes the order.
  decide(DB, receipt(DB, { poItemId }).qcRequestId);
  assert.ok(!DB.getGrnContext().openPoItems.some((i) => i.id === poItemId));
  const { draft, openPoItems } = DB.getGrnContext(grnId);
  assert.ok(openPoItems.some((i) => i.id === poItemId), 'its own line is still offered');
  assert.deepEqual([draft.rate, draft.freight, draft.non_claimable_tax, draft.po_item_id], [191.25, 120, 30, poItemId]);
  assert.throws(() => receipt(DB, { poItemId }), /no longer open/, 'for nobody else');

  const sent = { ...boss, draftId: grnId, poItemId, rate: draft.rate, freight: draft.freight, tax: draft.non_claimable_tax };
  receipt(DB, { ...sent, isConfirm: false, material: 'Latex', grossKg: 12600 });
  const again = receipt(DB, { ...sent, grossKg: 12600 });
  assert.deepEqual([again.grnId, again.grnNo, again.lotNo], [grnId, grnNo, oldLot]);
  const g = grnRow(grnId);
  assert.deepEqual([g.created_at, g.rate, g.freight, g.non_claimable_tax, g.po_item_id, g.net_mt, g.reopened_by], [stamp, 191.25, 120, 30, poItemId, 0.2, 'V. Deshmukh']);
  const lot = lotRow(oldLot);
  assert.deepEqual([lot.received_at, lot.received_qty, lot.remaining_qty, lot.landed_rate, lot.qc_status], [stamp, 200, 200, 192, 'Under QC']);
  const [request] = DB.getQcRequests().purchase.filter((r) => r.ref_id === grnId);
  assert.deepEqual([request.requested_by, request.reopened_by], ['G. Pawar', 'V. Deshmukh']);
  assert.ok(DB.getDailyReport(plantDate(-2)).receipts.some((r) => r.grn_no === grnNo));
  const before = one('SELECT received_qty AS x FROM po_items WHERE id = ?', poItemId).x;
  decide(DB, again.qcRequestId);
  assert.equal(one('SELECT received_qty AS x FROM po_items WHERE id = ?', poItemId).x, before + 200);
  tanksAgree();

  // Another material is another lot, still of the original day.
  const wrong = receipt(DB);
  DB.reopenReceipt(wrong.grnId, 'V. Deshmukh');
  const right = receipt(DB, { ...boss, draftId: wrong.grnId, material: 'Acid' });
  assert.equal(right.lotNo, wrong.lotNo.replace('LTX', 'ACD'));
  assert.equal(lotRow(wrong.lotNo), undefined);
});

test('only the Manager and the Owner can save, submit or delete an entry that is being corrected', async () => {
  const { DB } = await initializedEnv();
  const b = batch(DB);
  const g = receipt(DB);
  DB.reopenBatch(b.batchId, 'V. Deshmukh');
  DB.reopenReceipt(g.grnId, 'V. Deshmukh');
  const before = all();
  for (const role of ['Operator', 'Gatekeeper', 'Accountant', 'QC', undefined]) {
    for (const isSubmit of [true, false]) {
      assert.throws(() => batch(DB, { draftId: b.batchId, isSubmit, role }), /being corrected by V\. Deshmukh\. Only the Manager or the Owner/);
      assert.throws(() => receipt(DB, { draftId: g.grnId, isConfirm: isSubmit, role }), /being corrected by V\. Deshmukh/);
    }
    assert.throws(() => DB.deleteReceiptDraft(g.grnId, role), /being corrected by V\. Deshmukh/);
  }
  assert.deepEqual(all(), before);
  batch(DB, { ...boss, role: 'Owner', draftId: b.batchId });
  DB.deleteReceiptDraft(g.grnId, 'Owner');
  assert.equal(grnRow(g.grnId), undefined);
  tanksAgree();
});

test('a database from before corrections gets the new columns, and its data stays as it is', async () => {
  const env = await initializedEnv();
  env.DB.setDefaultDashboard(null); // a change, so the demo is kept
  env.use();
  const added = [['batch_materials', 'drawn_qty'], ['production_batches', 'reopened_by'], ['goods_receipts', 'reopened_by'], ['goods_receipts', 'received_by']];
  added.forEach(([table, column]) => exec(`ALTER TABLE ${table} DROP COLUMN ${column}`));
  const before = snapshotOf(env).tables;
  for (let start = 0; start < 2; start += 1) {
    const after = snapshotOf(await initializedEnv(env.file)).tables;
    added.forEach(([table, column]) => after[table].forEach((r) => { assert.equal(r[column], null); delete r[column]; }));
    assert.deepEqual(after, before);
  }
});
