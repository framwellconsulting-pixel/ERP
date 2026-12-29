import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows } from '../storage/db.js';
import { initializedEnv, plantDate } from './helpers/env.mjs';

const tank = (DB, id) => DB.getDashboardData('today').tanks.find((t) => t.id === id).current_mt;
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
// QC-accepted stock of a material, as the BOM planner sees it.
const accepted = (DB, material) => {
  const bom = DB.getBoms().find((b) => b.components.some((c) => c.material === material));
  return DB.planRequirements([{ bomId: bom.id, qty: 10 }]).find((r) => r.material === material).available;
};
// The bitumen tank with the most free room, counting space held for receipts under QC.
const roomiestBitumenTank = (DB) => {
  const { tanks } = DB.getDashboardData('today');
  const held = (id) => rows("SELECT COALESCE(SUM(net_mt), 0) AS q FROM goods_receipts WHERE qc_result = 'Under QC' AND tank_id = ?", [id])[0].q;
  return tanks.filter((t) => t.category === 'bitumen').map((t) => ({ ...t, free: t.capacity_mt - t.current_mt - held(t.id) }))
    .sort((a, b) => b.free - a.free)[0];
};

test('initializes a demo plant history that runs up to today and is saved to the file', async () => {
  const env = await initializedEnv();
  const data = env.DB.getDashboardData('today');

  assert.equal(data.tanks.length, 8);
  assert.ok(data.batches.length > 100, 'weeks of production history');
  assert.equal(data.metrics.length, 30);
  assert.equal(data.metrics[29].metric_date, plantDate(), 'the trend ends today');
  assert.ok(data.filteredBatches.length >= 1, 'batches were made today');
  assert.equal(data.stats.seed_skipped, 0, 'every planned step of the history went through');
  const open = env.DB.getSalesContext().challans.filter((d) => ['Draft', 'Dispatched'].includes(d.status)).map((d) => d.status);
  assert.deepEqual(open.sort(), ['Dispatched', 'Draft'], 'one challan waits for its tanker, one is on the road and not invoiced');
  assert.ok(fs.statSync(env.file).size > 100000);
});

test('submits production to QC, adds finished stock only on approval, and keeps it after a restart', async () => {
  const env = await initializedEnv();
  const context = env.DB.getBatchContext('Line 1');
  const bitumenLot = context.bitumenTankLots[1];
  const emulsifierLot = context.fifoRates.Emulsifier;
  const bit1 = tank(env.DB, 1);
  const emulsion = tank(env.DB, 5);
  const emulsifier = accepted(env.DB, 'Emulsifier');

  const saved = await env.DB.saveBatch({
    isSubmit: true, draftId: null, batchNo: context.nextBatchNo, line: 'Line 1', grade: 'RS', outputTankId: 5, bitumenTankId: 1,
    bitumenQty: 10, bitumenTemp: 142, soapPh: 2.4, blendTemp: 0, mixTime: 0, containers: [{ capacityKg: 1000, count: 15 }], startTime: '14:00', endTime: '16:00',
    qcStatus: 'Pass', totalCost: 494250, costPerMt: 32950, yieldPct: 98, operatorName: 'R. Sharma', remarks: 'Test batch', status: 'Done',
    bitumenLotNo: bitumenLot.lot_no, bitumenRate: bitumenLot.landed_rate, bitumenCost: 10 * bitumenLot.landed_rate,
    items: [{ material: 'Water', qty: 5200, unit: 'L' },
      { material: 'Emulsifier', lotNo: emulsifierLot.lot_no, qty: 50, unit: 'kg', rate: emulsifierLot.landed_rate, cost: 50 * emulsifierLot.landed_rate }]
  });

  // Raw material is used up at once; the finished output waits for QC.
  let data = env.DB.getDashboardData('today');
  let batch = data.batches.find((item) => item.batch_no === context.nextBatchNo);
  assert.equal(batch.status, 'Under QC');
  near(tank(env.DB, 1), bit1 - 10);
  near(tank(env.DB, 5), emulsion);
  near(accepted(env.DB, 'Emulsifier'), emulsifier - 50);
  assert.match(saved.qcNo, new RegExp(`^QC-${plantDate().slice(0, 4)}-`));

  env.DB.decideQc({ role: 'QC',
    requestId: saved.qcRequestId, decision: 'Approved', remarks: 'Residue 62%, within spec',
    fileName: 'qc_rs1.pdf', decidedBy: 'S. Kulkarni'
  });

  const reloaded = await initializedEnv(env.file);
  data = reloaded.DB.getDashboardData('today');
  batch = data.batches.find((item) => item.batch_no === context.nextBatchNo);

  assert.equal(batch.status, 'Done');
  assert.equal(batch.qc_status, 'Pass');
  near(tank(reloaded.DB, 1), bit1 - 10);
  near(tank(reloaded.DB, 5), emulsion + 15);
  near(accepted(reloaded.DB, 'Emulsifier'), emulsifier - 50);
});

test('supports the dashboard date ranges', async () => {
  const env = await initializedEnv();
  const today = env.DB.getDashboardData('today').filteredBatches;
  const week = env.DB.getDashboardData('7days').filteredBatches;
  const month = env.DB.getDashboardData('30days').filteredBatches;

  assert.ok(today.length < week.length && week.length < month.length);
  const since = plantDate(-29);
  assert.ok(month.every((b) => b.created_at.slice(0, 10) >= since));
});

test('a batch larger than the oldest lot draws the rest from the next lots, oldest first', async () => {
  const { DB } = await initializedEnv();
  const context = DB.getBatchContext('Line 2');
  const first = context.bitumenTankLots[1];
  const qty = Math.round((first.remaining_qty + 3) * 100) / 100; // 3 MT more than the oldest lot holds
  const bit1 = tank(DB, 1);
  assert.ok(bit1 > qty, 'tank 1 holds enough across its lots');

  const { batchId } = DB.saveBatch({
    isSubmit: true, batchNo: context.nextBatchNo, line: 'Line 2', grade: 'PMB 70', outputTankId: 6, bitumenTankId: 1, bitumenQty: qty,
    bitumenTemp: 175, soapPh: 0, blendTemp: 182, mixTime: 95, containers: [{ capacityKg: 200, count: 5 }], startTime: '', endTime: '', totalCost: 1, costPerMt: 1,
    yieldPct: 98, operatorName: 'A. Patel', remarks: '', bitumenLotNo: first.lot_no, bitumenRate: first.landed_rate, bitumenCost: 1, items: []
  });
  const used = DB.getBatchDetails(batchId).materials.filter((m) => m.material === 'Bitumen');
  assert.ok(used.length >= 2, 'more than one lot was used');
  assert.equal(used[0].lot_no, first.lot_no);
  near(used.reduce((s, m) => s + m.qty, 0), qty);
  near(tank(DB, 1), bit1 - qty);
  // The cost sheet is what those lots actually cost.
  const batch = DB.getBatchDetails(batchId).batch;
  near(batch.total_raw_cost, Math.round(used.reduce((s, m) => s + m.cost, 0) * 100) / 100);
});

test('rejects batches that exceed tank capacity without changing stock', async () => {
  const env = await initializedEnv();
  const context = env.DB.getBatchContext('Line 1');
  const bit1 = tank(env.DB, 1);
  const emulsion = tank(env.DB, 5);
  const count = env.DB.getDashboardData('today').batches.length;

  assert.throws(() => env.DB.saveBatch({
    isSubmit: true, draftId: null, batchNo: context.nextBatchNo, line: 'Line 1', grade: 'RS', outputTankId: 5, bitumenTankId: 1,
    bitumenQty: 10, bitumenTemp: 142, soapPh: 2.4, blendTemp: 0, mixTime: 0, containers: [{ capacityKg: 1000, count: 80 }], startTime: '14:00', endTime: '16:00',
    qcStatus: 'Pass', totalCost: 485000, costPerMt: 6063, yieldPct: 100, operatorName: 'R. Sharma', remarks: '', status: 'Done',
    bitumenLotNo: context.bitumenTankLots[1].lot_no, bitumenRate: 48500, bitumenCost: 485000, items: [{ material: 'Water', qty: 75000, unit: 'L' }]
  }), /not have enough free capacity/);

  near(tank(env.DB, 1), bit1);
  near(tank(env.DB, 5), emulsion);
  assert.equal(env.DB.getDashboardData('today').batches.length, count);
});

test('confirms receipts into QC, adds stock only on approval, and keeps the new lot after a restart', async () => {
  const env = await initializedEnv();
  const context = env.DB.getGrnContext();
  const target = roomiestBitumenTank(env.DB);
  const before = target.current_mt;

  const saved = await env.DB.saveReceipt({
    isConfirm: true, grnNo: context.nextGrnNo, lotNo: 'LOT-BIT-TEST-01', material: 'Bitumen', supplierId: 2, challanNo: 'CH-TEST-101',
    vehicleNo: 'MH-12-AB-1234', challanQty: 10, grossKg: 22000, tareKg: 12000, rate: 48000, freight: 10000, tax: 2000,
    qcResult: 'Accepted', remarks: 'Integration test GRN'
  });

  near(tank(env.DB, target.id), before);
  assert.equal(env.DB.getGrnContext().recentReceipts[0].qc_result, 'Under QC');
  env.DB.decideQc({ role: 'QC',
    requestId: saved.qcRequestId, decision: 'Approved', remarks: 'Penetration 62 dmm, VG-30 spec met',
    fileName: 'qc_vg30.pdf', decidedBy: 'S. Kulkarni'
  });

  const reloaded = await initializedEnv(env.file);
  const grn = reloaded.DB.getGrnContext().recentReceipts[0];

  near(tank(reloaded.DB, target.id), before + 10);
  assert.equal(grn.grn_no, context.nextGrnNo);
  assert.equal(grn.net_mt, 10);
  assert.equal(grn.qc_result, 'Accepted');
});

test('rejects overflowing receipts and reset rebuilds the demo plant', async () => {
  const env = await initializedEnv();
  const context = env.DB.getGrnContext();

  assert.throws(() => env.DB.saveReceipt({
    isConfirm: true, grnNo: context.nextGrnNo, lotNo: 'LOT-BIT-OVERFLOW', material: 'Bitumen', supplierId: 2, challanNo: 'CH-OVERFLOW',
    vehicleNo: 'MH-12-AB-1234', challanQty: 100, grossKg: 112000, tareKg: 12000, rate: 48000, freight: 0, tax: 0,
    qcResult: 'Accepted', remarks: ''
  }), /only [\d.]+ MT free/);

  env.DB.createInvoice({ customerId: 1, invoiceDate: plantDate(), dueDate: plantDate(), items: [{ productId: 1, qty: 1, rate: 38500 }], issue: false });
  const invoices = env.DB.getSalesContext().invoices.length;
  env.DB.resetDemo();
  assert.equal(env.DB.getSalesContext().invoices.length, invoices - 1, 'the test invoice is gone');
  const data = env.DB.getDashboardData('today');
  assert.ok(data.batches.length > 100);
  assert.equal(data.stats.user_changes, 0);
  assert.ok(env.DB.qcPendingCounts().total >= 1);
});
