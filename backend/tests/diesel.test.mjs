// Diesel is a material like the others, except that it is received in litres, has its own tank, and is fuel on a batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run, exec } from '../storage/db.js';
import { receiptFormFor } from '../views/forRole.js';
import { initializedEnv, newFile, openEnv, plantDate, snapshotOf, saveSnapshot } from './helpers/env.mjs';

const near = (a, b, what = '') => assert.ok(Math.abs(a - b) < 1e-6, `${what} expected ${b}, got ${a}`);
const one = (sql, ...params) => rows(sql, params)[0];
const grnRow = (id) => one('SELECT * FROM goods_receipts WHERE id = ?', id);
const lotOf = (grnId) => one('SELECT * FROM raw_material_lots WHERE lot_no = ?', grnRow(grnId).lot_no);
const tank = () => one("SELECT * FROM tanks WHERE category = 'diesel'");
const stock = (DB) => DB.getInventory().materials.find((m) => m.material === 'Diesel');
const decide = (DB, requestId, decision = 'Approved') => DB.decideQc({ role: 'QC', requestId, decision, remarks: 'ok', fileName: 'a.pdf' });
const receipt = (DB, over = {}) => DB.saveReceipt({
  isConfirm: true, material: 'Diesel', supplierId: 2, challanNo: 'D-1', vehicleNo: 'MH-43', challanLitres: 1000, litres: 1000,
  rate: 90, freight: 0, tax: 0, remarks: '', receivedBy: 'P. Gaikwad', role: 'Operator', ...over
});
const weighed = { material: 'Latex', supplierId: 5, challanQty: 0.1, grossKg: 12500, tareKg: 12400, rate: 200 };
const batch = (DB, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 2, bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90,
  containers: [{ capacityKg: 200, count: 5 }], startTime: '', endTime: '', totalCost: 0, costPerMt: 0, remarks: '', bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0,
  items: [{ material: 'Polymer', qty: 60, unit: 'kg' }], operatorName: 'A. Patel', role: 'Operator', ...over
});
const diesel = (qty) => ({ material: 'Diesel', qty, unit: 'L' });
const polymer = { material: 'Polymer', qty: 60, unit: 'kg' };

test('diesel is received in litres and reaches stock, its lot and its tank only when QC approves', async () => {
  const { DB } = await initializedEnv();
  const before = { ...stock(DB), tank: tank().current_mt };
  const { grnId, lotNo, qcRequestId } = receipt(DB, { litres: 2500.5, challanLitres: 2510, rate: 90, freight: 500, tax: 0.1, grossKg: 99999, tareKg: 1 });
  const grn = grnRow(grnId);
  assert.deepEqual([grn.gross_kg, grn.tare_kg, grn.net_mt, grn.challan_qty_mt], [0, 0, 2.5005, 2.51], 'weights are not used');
  assert.match(lotNo, /^LOT-DSL-/);
  const lot = lotOf(grnId);
  assert.deepEqual([lot.received_qty, lot.remaining_qty, lot.unit, lot.qc_status, lot.tank_id], [2500.5, 2500.5, 'L', 'Under QC', tank().id]);
  near(grn.landed_cost_per_unit, 90 + 500.1 / 2500.5, 'landed rate per litre');
  near(stock(DB).underQc, before.underQc + 2500.5);
  assert.equal(stock(DB).available, before.available, 'nothing in stock yet');
  const request = DB.getQcRequests().purchase.find((r) => r.id === qcRequestId);
  assert.deepEqual([request.qty, request.unit], [2500.5, 'L']);

  decide(DB, qcRequestId);
  near(stock(DB).available, before.available + 2500.5);
  near(tank().current_mt, before.tank + 2.5005);
  assert.equal(DB.getGrnContext().purchaseRates.Diesel, 90);
  const report = DB.getDailyReport().receipts.find((r) => r.grn_no === grn.grn_no);
  assert.deepEqual([report.qty, report.unit], [2500.5, 'L']);

  const rejected = receipt(DB);
  const held = { available: stock(DB).available, tank: tank().current_mt };
  decide(DB, rejected.qcRequestId, 'Rejected');
  assert.deepEqual({ available: stock(DB).available, tank: tank().current_mt }, held, 'rejected diesel is not added');
});

test('the server checks the litres itself', async () => {
  const { DB } = await initializedEnv();
  const count = () => one('SELECT COUNT(*) AS n FROM goods_receipts').n;
  const before = count();
  for (const litres of [undefined, null, '', 0, 'abc', '1e999', 0.0001]) {
    assert.throws(() => receipt(DB, { litres, grossKg: 12500, tareKg: 12400 }), /Enter the litres received|litres received must be a number/, String(litres));
  }
  assert.throws(() => receipt(DB, { litres: -5 }), /cannot be negative/);
  assert.throws(() => receipt(DB, { challanLitres: -5 }), /cannot be negative/);
  assert.throws(() => receipt(DB, { rate: 0 }), /Enter the rate/);
  assert.throws(() => receipt(DB, { ...weighed, grossKg: 0, tareKg: 0, litres: 500 }), /Net received quantity/, 'litres are not a weight');
  assert.equal(count(), before, 'nothing was saved');
});

test('a draft that changes between diesel and a weighed material keeps no quantity of the other', async () => {
  const { DB } = await initializedEnv();
  const draft = receipt(DB, { isConfirm: false, litres: 700, challanLitres: 710 });
  assert.equal(grnRow(draft.grnId).net_mt, 0.7);
  const latex = receipt(DB, { ...weighed, isConfirm: false, draftId: draft.grnId, litres: 700, challanLitres: 710 });
  let grn = grnRow(latex.grnId);
  assert.deepEqual([grn.gross_kg, grn.tare_kg, grn.net_mt, grn.challan_qty_mt], [12500, 12400, 0.1, 0.1]);
  const back = receipt(DB, { isConfirm: false, draftId: latex.grnId, litres: 0, challanLitres: 0, grossKg: 12500, tareKg: 12400, challanQty: 0.1 });
  grn = grnRow(back.grnId);
  assert.deepEqual([grn.gross_kg, grn.tare_kg, grn.net_mt, grn.challan_qty_mt], [0, 0, 0, 0]);
  const done = receipt(DB, { draftId: back.grnId, litres: 300 });
  assert.deepEqual([lotOf(done.grnId).received_qty, lotOf(done.grnId).unit], [300, 'L']);
  assert.match(done.lotNo, /^LOT-DSL-/);
});

test('a diesel order is received in parts, in litres; the gate needs no price', async () => {
  const { DB } = await initializedEnv();
  const [{ poId }] = DB.createPurchaseOrders([{ material: 'Diesel', qty: 1000, rate: 91.5, supplierId: 2 }]);
  const line = () => DB.getPurchaseOrders().find((p) => p.id === poId);
  const item = line().items[0];
  assert.deepEqual([item.unit, item.qty, item.amount], ['L', 1000, 91500]);
  const first = receipt(DB, { litres: 400, poItemId: item.id, atGate: true, rate: undefined, freight: undefined, tax: undefined });
  assert.equal(line().items[0].under_qc_qty, 400);
  assert.equal(grnRow(first.grnId).rate, 91.5, 'the rate of the order');
  const spot = receipt(DB, { litres: 50, atGate: true, rate: undefined });
  assert.ok(grnRow(spot.grnId).rate > 80 && grnRow(spot.grnId).rate < 95, 'the last rate paid');
  assert.doesNotMatch(JSON.stringify(receiptFormFor({ role: 'Gatekeeper' }, DB.getGrnContext())), /"rate"|landed|freight|91\.5/);
  decide(DB, first.qcRequestId);
  assert.deepEqual([line().status, line().items[0].received_qty], ['Partially received', 400]);
  near(line().open_value, 600 * 91.5);
  decide(DB, receipt(DB, { litres: 600, poItemId: item.id }).qcRequestId);
  assert.deepEqual([line().status, line().items[0].received_qty], ['Received', 1000]);
});

test('without a diesel tank, or without room in it, diesel is refused, and the message is in litres', async () => {
  const { DB } = await initializedEnv();
  run("UPDATE tanks SET current_mt = capacity_mt - 1.5 WHERE category = 'diesel'");
  const waiting = receipt(DB, { litres: 500 });
  assert.throws(() => receipt(DB, { litres: 1200.5 }), /Diesel tank has only 1,000 L free \(500 L is held for items waiting for QC\); 1,200\.5 L is needed\.$/);
  run("UPDATE tanks SET current_mt = capacity_mt - 0.2 WHERE category = 'diesel'");
  assert.throws(() => decide(DB, waiting.qcRequestId), /only 200 L free for 500 L\. Make room/);
  run("UPDATE tanks SET category = 'other' WHERE category = 'diesel'");
  assert.throws(() => receipt(DB), /There is no storage tank for Diesel\./);
  receipt(DB, { isConfirm: false });
});

test('the cost of diesel can be corrected, per litre, and counts in the purchase spend', async () => {
  const { DB } = await initializedEnv();
  const { grnId, qcRequestId } = receipt(DB, { litres: 2000 });
  const spend = () => DB.getWidgetData().purchases.spendByMaterial.find((m) => m.label === 'Diesel').value;
  const before = spend();
  decide(DB, qcRequestId);
  near(spend(), before + 180000);
  DB.correctReceiptCosts(grnId, { rate: 92, freight: 1000, tax: 0 });
  near(grnRow(grnId).landed_cost_per_unit, 92.5);
  near(lotOf(grnId).landed_rate, 92.5);
  near(spend(), before + 185000);
});

test('diesel on a batch is drawn from the oldest lots and costed, but is not part of the weight or the yield', async () => {
  const { DB } = await initializedEnv();
  const [oldest] = rows("SELECT * FROM raw_material_lots WHERE material = 'Diesel' AND qc_status = 'Accepted' AND remaining_qty > 0 ORDER BY received_at, id");
  decide(DB, receipt(DB, { litres: 1000, rate: 100 }).qcRequestId);
  run('UPDATE raw_material_lots SET remaining_qty = 30 WHERE id = ?', [oldest.id]); // so the batch needs two lots
  exec("UPDATE tanks SET current_mt = (SELECT SUM(remaining_qty) / 1000 FROM raw_material_lots WHERE material = 'Diesel' AND qc_status = 'Accepted') WHERE category = 'diesel'");
  const before = { stock: stock(DB).available, tank: tank().current_mt };
  const plain = DB.getBatchDetails(batch(DB).batchId).batch;
  const { batchId, qcRequestId } = batch(DB, { items: [polymer, diesel(80.5)] });
  const { batch: b, materials } = DB.getBatchDetails(batchId);
  assert.equal(b.yield_pct, plain.yield_pct);
  const used = materials.filter((m) => m.material === 'Diesel');
  assert.deepEqual([used.length, used[0].lot_no, used[0].qty, used[1].qty, used[0].unit], [2, oldest.lot_no, 30, 50.5, 'L']);
  near(b.total_raw_cost - plain.total_raw_cost, used.reduce((s, m) => s + m.cost, 0), 'its cost is in the batch');
  assert.ok(used.every((m) => m.cost > 0));
  near(stock(DB).available, before.stock - 80.5);
  near(tank().current_mt, before.tank - 0.0805);
  const listed = DB.getDashboardData('today').batches.find((x) => x.id === batchId);
  assert.equal(listed.additives_kg, 60, 'litres are not added to kilograms');

  // QC rejects the batch: the diesel stays used, as every other material does.
  decide(DB, qcRequestId, 'Rejected');
  near(stock(DB).available, before.stock - 80.5);

  // 2 MT of bitumen and 60 kg of polymer cannot give 2.2 MT, however much diesel was burnt.
  const tooMuch = { containers: [{ capacityKg: 200, count: 11 }] };
  assert.throws(() => batch(DB, { ...tooMuch, items: [polymer, diesel(500)] }), /more than the raw material used \(2\.06 MT\)/);
  assert.throws(() => batch(DB, { items: [polymer, { ...diesel(5), unit: 'kg' }] }), /Diesel is kept in L/);
  assert.throws(() => batch(DB, { items: [polymer, diesel(999999)] }), /Only [\d.]+ L of QC-accepted Diesel is in stock/);
});

test('taking a batch back returns its diesel exactly, and says so in litres when the tank has no room for it', async () => {
  const { DB } = await initializedEnv();
  const state = () => JSON.stringify([rows('SELECT lot_no, remaining_qty FROM raw_material_lots'), rows('SELECT name, current_mt FROM tanks')]
    .map((list) => list.map((r) => Object.values(r).map((v) => (typeof v === 'number' ? Number(v.toFixed(9)) : v)))));
  const before = state();
  const { batchId } = batch(DB, { items: [polymer, diesel(77.77)] });
  assert.notEqual(state(), before);
  const { capacity_mt: capacity } = tank();
  run("UPDATE tanks SET capacity_mt = current_mt + 0.05 WHERE category = 'diesel'");
  assert.throws(() => DB.reopenBatch(batchId, 'V. Deshmukh'), /Diesel tank has only 50 L free; 77\.8 L is needed/);
  run("UPDATE tanks SET capacity_mt = ? WHERE category = 'diesel'", [capacity]);
  DB.reopenBatch(batchId, 'V. Deshmukh');
  assert.equal(state(), before);
  const { draftMaterials } = DB.getBatchContext('Line 2', batchId);
  assert.deepEqual(draftMaterials.filter((m) => m.material === 'Diesel').map((m) => [m.qty, m.unit]), [[77.77, 'L']]);
});

test('diesel can be on a bill of materials, and the planner asks for litres', async () => {
  const { DB } = await initializedEnv();
  const { bomId } = DB.saveBom({ name: 'RS with fuel', productId: 1, outputQty: 10, components: [{ material: 'Bitumen', qty: 6 }, { material: 'Diesel', qty: 5000, scrapPct: 0 }] });
  receipt(DB, { litres: 100 });
  const plan = DB.planRequirements([{ bomId, qty: 20 }]).find((r) => r.material === 'Diesel');
  assert.deepEqual([plan.unit, plan.required, plan.purchasable, plan.supplierId], ['L', 10000, true, 2]);
  near(plan.available, stock(DB).available);
  assert.ok(plan.underQc >= 100);
  near(plan.shortfall, 10000 - plan.available - plan.onOrder - plan.underQc);
});

test('the demo buys and uses diesel through the normal steps', async () => {
  await initializedEnv();
  assert.equal(one("SELECT value FROM summary_stats WHERE key = 'seed_skipped'").value, 0);
  const bought = rows("SELECT * FROM goods_receipts WHERE material = 'Diesel'");
  assert.ok(bought.length >= 3 && bought.every((g) => g.po_item_id && g.net_mt === 4));
  const unused = rows("SELECT batch_no FROM production_batches b WHERE NOT EXISTS (SELECT 1 FROM batch_materials m WHERE m.batch_id = b.id AND m.material = 'Diesel')");
  assert.deepEqual(unused, []);
  assert.ok(tank().current_mt > 0 && tank().current_mt < tank().capacity_mt);
});

test('a demo from before gets the diesel tank once; the old diesel log stays, also after a reset; a real database gets no tank', async () => {
  const env = await initializedEnv();
  env.DB.setDefaultDashboard(null); // a change, so the demo is kept
  const snap = snapshotOf(env);
  snap.tables.tanks = snap.tables.tanks.filter((t) => t.category !== 'diesel');
  snap.tables.diesel_log = [{ id: 1, log_date: plantDate(-1), kind: 'Used', litres: 60, details: 'Generator', entered_by: 'A. Patel', created_at: `${plantDate(-1)} 10:00` }];
  saveSnapshot(env, snap);
  const old = snapshotOf(env).tables;
  let again;
  for (let start = 0; start < 2; start += 1) {
    again = openEnv(env.file);
    const { tables } = snapshotOf(again);
    assert.deepEqual(tables.tanks.filter((t) => t.category === 'diesel').map((t) => [t.name, t.current_mt]), [['Diesel tank', 0]]);
    assert.deepEqual({ ...tables, tanks: tables.tanks.filter((t) => t.category !== 'diesel') }, old);
  }
  again.DB.resetDemo();
  assert.deepEqual(snapshotOf(again).tables.diesel_log, old.diesel_log);

  const real = openEnv(newFile(), { demo: false });
  assert.equal(real.DB.getGrnContext().receivingTanks.Diesel, null);
  assert.deepEqual(rows('SELECT * FROM tanks'), []);
});
