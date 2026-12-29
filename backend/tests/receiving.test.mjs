// Which tank a goods receipt goes into. The server picks it; nobody enters it, nor a grade, temperature or certificate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run } from '../storage/db.js';
import { initializedEnv } from './helpers/env.mjs';

const receipt = (DB, over = {}) => DB.saveReceipt({
  isConfirm: true, material: 'Bitumen', supplierId: 2, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 5, grossKg: 17400, tareKg: 12400,
  rate: 48000, freight: 0, tax: 0, remarks: '', ...over
});
const saved = (id) => rows('SELECT * FROM goods_receipts WHERE id = ?', [id])[0];
const decide = (DB, requestId, decision = 'Approved') => DB.decideQc({ role: 'QC', requestId, decision, remarks: 'ok', fileName: 'a.pdf' });
const REMOVED = ['tank_id', 'tank_name', 'grade_viscosity', 'temp_c', 'test_cert_name'];

// Two bitumen tanks (1 and 2) with a known free space and nothing waiting for QC.
async function plant(free1, free2) {
  const env = await initializedEnv();
  env.DB.getQcRequests().purchase.filter((r) => r.status === 'Pending').forEach((r) => decide(env.DB, r.id, 'Rejected'));
  const setFree = (id, free) => { env.use(); run('UPDATE tanks SET current_mt = capacity_mt - ? WHERE id = ?', [free, id]); };
  setFree(1, free1);
  setFree(2, free2);
  return { DB: env.DB, setFree };
}

test('a receipt goes into the tank with the most free space, less what waits for QC, and the form shows the same tank', async () => {
  const { DB } = await plant(20, 24);
  const picked = [];
  for (let i = 0; i < 4; i += 1) { // 20/24, 20/19, 15/19, 15/14
    const shown = DB.getGrnContext().receivingTanks.Bitumen;
    const { grnId, lotNo } = receipt(DB);
    const grn = saved(grnId);
    assert.equal(grn.tank_id, shown.id, 'as shown on the form');
    assert.equal(rows('SELECT tank_id FROM raw_material_lots WHERE lot_no = ?', [lotNo])[0].tank_id, grn.tank_id);
    picked.push(grn.tank_id);
  }
  assert.deepEqual(picked, [2, 1, 2, 1]);
  const { id, free, reserved } = DB.getGrnContext().receivingTanks.Bitumen;
  assert.deepEqual([id, Math.round(free), Math.round(reserved)], [2, 14, 10]);

  // Every other material has its own kind of tank, also for an order and at the gate.
  const { receivingTanks } = DB.getGrnContext();
  assert.deepEqual(Object.values(receivingTanks).map((t) => t.category), ['bitumen', 'chemical', 'chemical', 'chemical', 'polymer', 'chemical', 'chemical', 'diesel']);
  const [{ poId }] = DB.createPurchaseOrders([{ material: 'Polymer', qty: 100, rate: 245, supplierId: 3 }], {});
  const poItemId = DB.getOpenPoItems().find((i) => i.po_id === poId).id;
  const { grnId } = receipt(DB, { material: 'Polymer', supplierId: 3, poItemId, grossKg: 12500, atGate: true });
  assert.equal(saved(grnId).tank_id, receivingTanks.Polymer.id);
});

test('a tank, grade, temperature or certificate sent by the browser is ignored', async () => {
  const { DB } = await plant(20, 24);
  const sent = { tankId: 1, grade: 'VG-10', tempC: 150, certName: 'coa.pdf' };
  const grn = saved(receipt(DB, sent).grnId);
  assert.deepEqual([grn.tank_id, grn.grade_viscosity, grn.temp_c, grn.test_cert_name], [2, null, null, null]);
  assert.equal(saved(receipt(DB, { ...sent, tankId: 5 }).grnId).tank_id, 1, 'not even a tank for finished goods');
  assert.equal(saved(receipt(DB, { ...sent, isConfirm: false }).grnId).tank_id, null, 'a draft has no tank yet');
});

test('an old draft gets its tank when it is confirmed, and keeps the grade, temperature and certificate it had', async () => {
  const { DB } = await plant(20, 24);
  const old = () => {
    const { grnId } = receipt(DB, { isConfirm: false });
    run("UPDATE goods_receipts SET tank_id = 1, grade_viscosity = 'VG-10', temp_c = 155, test_cert_name = 'coa.pdf' WHERE id = ?", [grnId]);
    return grnId;
  };
  const same = saved(receipt(DB, { draftId: old() }).grnId);
  assert.deepEqual([same.tank_id, same.grade_viscosity, same.temp_c, same.test_cert_name], [2, 'VG-10', 155, 'coa.pdf']);
  const other = saved(receipt(DB, { draftId: old(), material: 'Latex' }).grnId);
  assert.deepEqual([other.grade_viscosity, other.temp_c, other.test_cert_name], [null, null, null], 'they were for another material');
});

test('a load no tank can take is refused and nothing is saved; a draft of it can be kept', async () => {
  const { DB } = await plant(3, 4);
  const count = () => rows('SELECT COUNT(*) AS n FROM goods_receipts')[0].n;
  const before = count();
  const { name } = DB.getGrnContext().receivingTanks.Bitumen;
  assert.throws(() => receipt(DB), new RegExp(`^Error: No tank has room for this load\\. ${name.replace(/[()]/g, '\\$&')} has only 4\\.0 MT free; 5\\.00 MT is needed\\.$`));
  assert.equal(count(), before);
  receipt(DB, { isConfirm: false });
  run("UPDATE tanks SET category = 'other' WHERE category = 'bitumen'");
  assert.equal(DB.getGrnContext().receivingTanks.Bitumen, null);
  assert.throws(() => receipt(DB), /There is no storage tank for Bitumen/);
});

test('a tank that filled up while the receipt waited for QC still stops the approval', async () => {
  const { DB, setFree } = await plant(10, 24);
  const { qcRequestId, grnId } = receipt(DB);
  setFree(2, 1);
  assert.throws(() => decide(DB, qcRequestId), /has only 1\.0 MT free for 5\.00 MT\. Make room before approving/);
  assert.equal(saved(grnId).qc_result, 'Under QC');
  setFree(2, 6);
  decide(DB, qcRequestId);
  assert.equal(saved(grnId).qc_result, 'Accepted');
});

test('no screen gets the tank, grade, temperature or certificate of a receipt; the database keeps them', async () => {
  const { DB } = await plant(20, 24);
  const { grnId } = receipt(DB);
  receipt(DB, { isConfirm: false });
  run("UPDATE goods_receipts SET grade_viscosity = 'VG-30', temp_c = 150, test_cert_name = 'coa.pdf'");
  const form = DB.getGrnContext(DB.getGrnContext().drafts[0].id);
  const lists = [form.recentReceipts, form.costReceipts, form.drafts, [form.draft], DB.getQcRequests().purchase, DB.getWidgetData().purchases.recentReceipts];
  lists.forEach((list, i) => {
    assert.ok(list.length, `list ${i}`);
    list.forEach((r) => assert.deepEqual(REMOVED.filter((field) => field in r), [], `list ${i}`));
  });
  decide(DB, DB.getQcRequests().purchase.find((r) => r.ref_id === grnId).id);
  DB.correctReceiptCosts(grnId, { rate: 49000 });
  const grn = saved(grnId);
  assert.deepEqual([grn.tank_id, grn.grade_viscosity, grn.temp_c, grn.test_cert_name], [2, 'VG-30', 150, 'coa.pdf']);
});
