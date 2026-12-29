// The output of a batch: containers × capacity, on the form, the server, the drafts and every place that shows it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run, exec } from '../storage/db.js';
import { readOutput } from '../../shared/plant.js';
import { initializedEnv, newFile, openEnv, plantDate, snapshotOf } from './helpers/env.mjs';

const box = (capacityKg, count) => ({ capacityKg, count });
const save = (DB, containers, over = {}) => DB.saveBatch({
  isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 2, bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90,
  containers, startTime: '', endTime: '', totalCost: 0, costPerMt: 0, remarks: '', bitumenLotNo: '', bitumenRate: 0, bitumenCost: 0, items: [], ...over
});
const saved = (DB, id) => DB.getBatchDetails(id).batch;

test('containers of different sizes add up without drifting, to the kilogram', () => {
  const total = (...list) => readOutput(list).finishedQty;
  assert.equal(total(box(200, 40), box(1000, 5)), 13);
  assert.equal(total(box(33.333, 3)), 0.1);
  assert.equal(total(...Array(10).fill(box(0.1, 1))), 0.001);
  assert.equal(total(box('180.5', '3')), 0.542);
  assert.equal(total(box(200, 2), box(200, 3)), 1, 'the same size twice');
  assert.deepEqual(readOutput([box('', ''), box('200', '4'), {}]), { containers: [box(200, 4)], finishedQty: 0.8, error: '' }, 'blank rows are no rows');
});

test('the server works out the finished quantity and ignores a sent total', async () => {
  const { DB } = await initializedEnv();
  const { batchId, qcRequestId } = save(DB, [box(200, 7), box(130, 1), box(200, 1)], { finishedQty: 99, yieldPct: 5 });
  const batch = saved(DB, batchId);
  assert.equal(batch.finished_qty_mt, 1.73);
  assert.equal(batch.yield_pct, 86.5);
  assert.deepEqual(batch.containers.map((c) => ({ ...c })), [box(200, 7), box(130, 1), box(200, 1)], 'as entered');
  const before = DB.getInventory().tanks.find((t) => t.id === 6).current_mt;
  DB.decideQc({ role: 'QC', requestId: qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  assert.ok(Math.abs(DB.getInventory().tanks.find((t) => t.id === 6).current_mt - before - 1.73) < 1e-6);
});

test('a bad row is refused by its number and nothing is saved', async () => {
  const { DB } = await initializedEnv();
  const before = snapshotOf({ use() {} }).tables;
  const good = box(200, 5);
  for (const bad of ['', 0, -200, 'abc', Infinity, 'Infinity', NaN, 50001, 1e300, '0x10', 0.0001, [200], {}, true]) {
    assert.throws(() => save(DB, [good, box(bad, 2)]), /Output row 2: enter the container capacity/, `capacity ${bad}`);
  }
  for (const bad of ['', null, 0, -1, 1.5, 'two', Infinity, 1e300, 100001, [1], true]) {
    assert.throws(() => save(DB, [good, box('', ''), box(200, bad)]), /Output row 3: enter the number of containers/, `count ${bad}`);
  }
  for (const none of [undefined, null, [], [box('', '')]]) assert.throws(() => save(DB, none, { finishedQty: 1 }), /Enter the output/);
  for (const isSubmit of [true, false]) {
    for (const odd of ['200 x 5', { 0: good }, 5, [null], ['200']]) assert.throws(() => save(DB, odd, { isSubmit }), /must be a list/);
  }
  assert.throws(() => save(DB, [box(0.4, 1)]), /less than 1 kg/);
  assert.throws(() => save(DB, [box(1000, 3)]), /more than the raw material used/);
  assert.throws(() => save(DB, [box(50000, 100000)]), /more than the raw material used/);
  assert.deepEqual(snapshotOf({ use() {} }).tables, before);
});

test('a line that does not exist is refused, for a draft too', async () => {
  const { DB } = await initializedEnv();
  const count = () => rows('SELECT COUNT(*) AS n FROM production_batches')[0].n;
  const before = count();
  for (const isSubmit of [true, false]) {
    for (const line of ['Line 4', '__proto__', 'constructor', '', null, undefined, {}, ['Line 1']]) {
      assert.throws(() => save(DB, [box(200, 5)], { isSubmit, line }), /Choose one of the production lines/, String(isSubmit));
    }
  }
  assert.equal(count(), before);
});

test('a draft keeps half-filled rows, and its rows are replaced when it is saved again or submitted', async () => {
  const { DB } = await initializedEnv();
  const { batchId } = save(DB, [box('200', '4'), box('1000', ''), box('', '3'), box('', '')], { isSubmit: false });
  const reopened = () => DB.getBatchContext('Line 2', batchId).draftContainers.map((c) => [c.capacityKg, c.count]);
  assert.deepEqual(reopened(), [[200, 4], [1000, null], [null, 3]]);
  assert.equal(saved(DB, batchId).finished_qty_mt, 0.8);
  assert.throws(() => save(DB, DB.getBatchContext('Line 2', batchId).draftContainers, { draftId: batchId }), /Output row 2/);
  assert.equal(reopened().length, 3, 'a refused submit changes nothing');

  save(DB, [box(180, 2)], { isSubmit: false, draftId: batchId });
  assert.deepEqual(reopened(), [[180, 2]]);
  save(DB, [], { isSubmit: false, draftId: batchId });
  assert.deepEqual([reopened(), saved(DB, batchId).finished_qty_mt], [[], 0], 'cleared rows leave no old total');
  save(DB, [box(200, 9)], { draftId: batchId });
  assert.deepEqual(rows('SELECT capacity_kg, count FROM batch_containers WHERE batch_id = ?', [batchId]).map((c) => ({ ...c })), [{ capacity_kg: 200, count: 9 }]);
});

test('an older draft keeps its quantity until containers replace it, and cannot be submitted without them', async () => {
  const { DB } = await initializedEnv();
  const { batchId } = save(DB, [], { isSubmit: false });
  run('UPDATE production_batches SET finished_qty_mt = 1.5 WHERE id = ?', [batchId]);
  const qty = () => saved(DB, batchId).finished_qty_mt;
  save(DB, [box(200, '')], { isSubmit: false, draftId: batchId });
  assert.equal(qty(), 1.5);
  assert.throws(() => save(DB, [], { draftId: batchId }), /Enter the output/);
  assert.equal(qty(), 1.5);
  save(DB, [box(200, 6)], { isSubmit: false, draftId: batchId });
  assert.equal(qty(), 1.2);
});

test('the form suggests sizes that were used, and no others', async () => {
  const { DB } = openEnv(newFile(), { demo: false });
  const sizes = () => DB.getBatchContext('Line 2').containerSizes;
  assert.deepEqual(sizes(), []);
  const { DB: demo } = await initializedEnv();
  save(demo, [box(777, 2)], { isSubmit: false });
  const used = demo.getBatchContext('Line 2').containerSizes;
  assert.deepEqual(used, [1000, 400, 200], 'no draft sizes and no part-filled last containers');
});

test('QC, the batch window and the daily report show the containers; a batch from before has only its quantity', async () => {
  const { DB } = await initializedEnv();
  const { batchId, batchNo } = save(DB, [box(200, 6), box(500, 1)]);
  const old = save(DB, [box(200, 5)]);
  run('DELETE FROM batch_containers WHERE batch_id = ?', [old.batchId]);
  const views = (id, no) => [saved(DB, id), DB.getQcRequests().production.find((r) => r.ref_id === id), DB.getDailyReport(plantDate()).batches.find((b) => b.batch_no === no)];
  for (const v of views(batchId, batchNo)) assert.deepEqual([v.finished_qty_mt, v.containers.map((c) => [c.capacityKg, c.count])], [1.7, [[200, 6], [500, 1]]]);
  for (const v of views(old.batchId, old.batchNo)) assert.deepEqual([v.finished_qty_mt, v.containers], [1, []]);
});

test('every demo batch is filled into containers that make up exactly its quantity', async () => {
  const { DB } = await initializedEnv();
  const check = () => {
    const batches = rows("SELECT * FROM production_batches WHERE status != 'Draft'");
    assert.ok(batches.length > 60);
    for (const b of batches) {
      const { containers, finishedQty, error } = readOutput(saved(DB, b.id).containers);
      assert.ok(containers.length && !error, b.batch_no);
      assert.equal(finishedQty, b.finished_qty_mt, b.batch_no);
    }
    assert.equal(rows('SELECT COUNT(*) AS n FROM batch_containers WHERE batch_id NOT IN (SELECT id FROM production_batches)')[0].n, 0);
  };
  check();
  const { batchId } = save(DB, [box(777, 1)]);
  DB.resetDemo();
  check();
  assert.equal(rows('SELECT COUNT(*) AS n FROM batch_containers WHERE capacity_kg = 777')[0].n, 0, `the rows of batch ${batchId} went with it`);
});

test('a database from before containers gets the empty table, and nothing else changes', async () => {
  const env = await initializedEnv();
  env.DB.setDefaultDashboard(null); // a change, so the demo is kept
  env.use();
  exec('DROP TABLE batch_containers');
  const before = snapshotOf(env).tables;
  for (let start = 0; start < 2; start += 1) {
    const { batch_containers: added, ...rest } = snapshotOf(await initializedEnv(env.file)).tables;
    assert.deepEqual(added, []);
    assert.deepEqual(rest, before);
  }
});
