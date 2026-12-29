// The third production line, Polymer Bitumen, from the batch to the sale, and how an older demo gets it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run } from '../storage/db.js';
import { LINES } from '../../shared/plant.js';
import { initializedEnv, newFile, openEnv, plantDate, saveSnapshot, snapshotOf } from './helpers/env.mjs';

const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
const tankOf = (DB, category) => DB.getInventory().tanks.find((t) => t.category === category);
const stock = (DB) => tankOf(DB, 'finished_polymer').current_mt;
const productOf = (DB) => DB.getProducts().find((p) => p.line === 'Line 3');
const batch = (DB, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 3', grade: 'Polymer Bitumen', outputTankId: tankOf(DB, 'finished_polymer')?.id, bitumenTankId: 1, bitumenQty: 1, bitumenTemp: 175,
  soapPh: 0, blendTemp: 180, mixTime: 90, containers: [{ capacityKg: 200, count: 5 }], startTime: '', endTime: '', totalCost: 0, costPerMt: 0, remarks: 'line 3 test',
  bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0, items: [{ material: 'Polymer', qty: 20, unit: 'kg' }], ...over
});

test('Line 3 has its own tank and grade, and works from the batch to the sale and the return', async () => {
  const { DB } = await initializedEnv();
  const start = stock(DB);
  const pmb = tankOf(DB, 'finished_pmb');
  assert.deepEqual(DB.getBatchContext('Line 3').grades, ['Polymer Bitumen']);
  assert.throws(() => batch(DB, { outputTankId: pmb.id }), /Select an output tank for Line 3/);
  assert.throws(() => batch(DB, { grade: 'PMB 70' }), /Select a grade that is made on Line 3/);
  assert.throws(() => batch(DB, { line: 'Line 4' }), /Choose one of the production lines/);

  const { batchNo, qcRequestId } = batch(DB);
  near(stock(DB), start, 'not in stock before QC');
  assert.equal(DB.getQcRequests().production.find((r) => r.id === qcRequestId).line, 'Line 3');
  DB.decideQc({ role: 'QC', requestId: qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  near(stock(DB), start + 1, 'after QC');
  near(tankOf(DB, 'finished_pmb').current_mt, pmb.current_mt, 'the PMB tank is not touched');
  assert.equal(DB.getDailyReport(plantDate()).batches.find((b) => b.batch_no === batchNo).line, 'Line 3');

  const { id: productId, rate } = productOf(DB);
  const sale = { customerId: 1, items: [{ productId, qty: 2, rate }] };
  const { dcId } = DB.saveChallan({ ...sale, dcDate: plantDate(), vehicleNo: 'MH-12', dispatch: true });
  near(stock(DB), start - 1, 'after dispatch');
  near(DB.getSalesContext().finishedStock.finished_polymer, start - 1, 'the sales page shows it');
  const { invoiceId } = DB.createInvoice({ ...sale, dcId, invoiceDate: plantDate(), dueDate: plantDate(), issue: true });
  DB.createSalesReturn({ invoiceId, restock: true, items: [{ productId, qty: 0.5 }] });
  near(stock(DB), start - 0.5, 'after the return');
  assert.throws(() => DB.saveChallan({ ...sale, dcDate: plantDate(), vehicleNo: 'V', dispatch: true, items: [{ productId, qty: 500, rate }] }), /Not enough finished Polymer Bitumen in stock/);
  const { bomId } = DB.saveBom({ name: 'Line 3 mix', productId, outputQty: 10, components: [{ material: 'Bitumen', qty: 9.7 }] });
  assert.equal(DB.getBoms().find((b) => b.id === bomId).line, 'Line 3');
});

test('grades come from the product list: a new product is a new grade', async () => {
  const { DB } = await initializedEnv();
  assert.deepEqual(DB.getBatchContext('Line 1').grades, ['RS', 'MS', 'SS']);
  assert.deepEqual(DB.getBatchContext('Line 2').grades, ['PMB 40', 'PMB 70', 'PMB 120']);
  run("INSERT INTO products (code, name, line, grade, tank_category, unit, rate) VALUES ('PB-2', 'Polymer Bitumen heavy', 'Line 3', 'PB Heavy', 'finished_polymer', 'MT', 60000)");
  assert.deepEqual(DB.getBatchContext('Line 3').grades, ['Polymer Bitumen', 'PB Heavy']);
  assert.ok(batch(DB, { grade: 'PB Heavy' }).qcRequestId);
});

test('the demo history has batches of every line, passed, failed and sold', async () => {
  const { tables } = snapshotOf(await initializedEnv());
  for (const { id, output } of LINES) {
    const batches = tables.production_batches.filter((b) => b.line === id);
    assert.ok(batches.filter((b) => b.status === 'Done').length > 20 && batches.some((b) => b.status === 'QC fail'), id);
    const products = tables.products.filter((p) => p.line === id);
    assert.ok(products.every((p) => p.tank_category === output));
    assert.ok(tables.invoice_items.filter((i) => products.some((p) => p.id === i.product_id)).length > 10, `${id} is sold`);
  }
});

test('a demo from before Line 3 gets its tank, product and target once, and nothing else changes', async () => {
  const env = await initializedEnv();
  env.DB.setDefaultDashboard(null); // a change, so the demo is kept
  const snap = snapshotOf(env);
  const { tables: t } = snap;
  t.tanks = t.tanks.filter((x) => x.category !== 'finished_polymer');
  t.products = t.products.filter((p) => p.line !== 'Line 3');
  t.summary_stats = t.summary_stats.filter((x) => x.key !== 'line3_target_mt');
  t.products.push({ ...t.products[0], id: 40, code: 'OWN', grade: 'Own', line: 'Line 1' }); // so no id can be counted on
  t.tanks.push({ ...t.tanks[0], id: 7, name: 'Bitumen tank 3' });
  saveSnapshot(env, snap);
  const old = snapshotOf(env).tables;

  const upgraded = snapshotOf(openEnv(env.file)).tables;
  const added = (table) => upgraded[table].filter((r) => !old[table].some((o) => JSON.stringify(o) === JSON.stringify(r)));
  assert.deepEqual(added('tanks').map((x) => [x.category, x.current_mt]), [['finished_polymer', 0]]);
  assert.deepEqual(added('products').map((p) => [p.line, p.grade, p.tank_category]), [['Line 3', 'Polymer Bitumen', 'finished_polymer']]);
  assert.deepEqual(added('summary_stats').map((x) => x.key), ['line3_target_mt']);
  for (const table of Object.keys(old)) {
    const extra = ['tanks', 'products', 'summary_stats'].includes(table) ? 1 : 0;
    assert.equal(upgraded[table].length, old[table].length + extra, table);
    assert.equal(added(table).length, extra, table);
  }
  const again = openEnv(env.file);
  assert.deepEqual(snapshotOf(again).tables, upgraded, 'the next start changes nothing');
  const { DB } = again;
  assert.ok(batch(DB).qcRequestId, 'and Line 3 works');
});

test('a real database gets no rows for Line 3', async () => {
  const { DB } = openEnv(newFile(), { demo: false });
  assert.deepEqual([rows('SELECT * FROM tanks').length, rows('SELECT * FROM summary_stats').length, DB.getProducts().length], [0, 0, 0]);
  const { grades, tanks } = DB.getBatchContext('Line 3');
  assert.deepEqual([grades, tanks], [[], []], 'the page says the line is not set up');
  assert.throws(() => batch(DB, { outputTankId: 1 }), /Select a grade that is made on Line 3/);
});
