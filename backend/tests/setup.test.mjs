// Plant setup: tanks, products, materials and suppliers, from an empty database on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run } from '../storage/db.js';
import { initializedEnv, newFile, openEnv, plantDate, snapshotOf } from './helpers/env.mjs';

test('a new plant has nothing but bitumen, water and diesel to choose from, and no entries', () => {
  const env = openEnv(newFile(), { demo: false });
  const { tables } = snapshotOf(env);
  assert.deepEqual(Object.keys(tables).filter((t) => tables[t].length), ['products', 'sqlite_sequence'].filter((t) => tables[t]));
  assert.deepEqual(tables.products.map((p) => p.code), ['HCL', 'WATER'], 'only billed, never made');
  assert.deepEqual(env.DB.materialNames().map((m) => m.name), ['Bitumen VG10', 'Water', 'Diesel']);
  assert.ok(env.DB.materialNames().every((m) => !('defaultRate' in m)), 'the list never shows a rate');
});

test('materials added in Plant Setup: kept after a restart, received into their own store and used on a batch', async () => {
  const file = newFile();
  const { DB } = openEnv(file, { demo: false });
  for (const [name, tank] of [['Bitumen VG30', 'bitumen_other'], ['SBS', 'polymer'], ['PPA', 'chemical']]) DB.saveMaterial({ name, tank });
  for (const [over, why] of [[{ name: '' }, /Enter the name/], [{ name: 'sbs' }, /already in the material list/], [{ name: 'diesel' }, /already/], [{ tank: 'bitumen' }, /where the material is stored/]]) {
    assert.throws(() => DB.saveMaterial({ name: 'New', tank: 'chemical', ...over }), why);
  }
  const again = openEnv(file, { demo: false }).DB;
  assert.deepEqual(again.materialNames().map((m) => m.name), ['Bitumen VG10', 'Water', 'Diesel', 'Bitumen VG30', 'SBS', 'PPA']);
  assert.ok(!(await initializedEnv()).DB.materialNames().some((m) => m.name === 'SBS'), 'another database keeps its own list');

  const { supplierId } = DB.saveSupplier({ name: 'A supplier', code: '' });
  assert.throws(() => DB.saveSupplier({ name: 'a SUPPLIER' }), /already in the supplier list/);
  const tank = (name, category) => DB.saveTank({ name, category, capacity: 100, reorderPct: 10 }).tankId;
  const [vg10, vg30, sbs, output] = [tank('VG10', 'bitumen'), tank('VG30', 'bitumen_other'), tank('Polymers', 'polymer'), tank('PMB', 'finished_pmb')];
  DB.saveProduct({ line: 'Line 2', name: 'PMB one', grade: 'One', rate: '', hsn: '' });
  const approve = (requestId) => DB.decideQc({ role: 'QC', requestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  const receive = (material, kg) => {
    DB.saveReceipt({ isConfirm: true, material, supplierId, challanNo: material, vehicleNo: 'V', challanQty: kg / 1000, grossKg: kg + 10000, tareKg: 10000, rate: 1, freight: 0, tax: 0, remarks: '' });
    approve(DB.getQcRequests().purchase.find((r) => r.status === 'Pending').id);
  };
  receive('Bitumen VG10', 20000); receive('Bitumen VG30', 20000); receive('SBS', 2000);
  const level = (id) => DB.getTanks().find((t) => t.id === id).current_mt;
  assert.deepEqual([vg10, vg30, sbs].map(level), [20, 20, 2], 'each in its own store');
  // Both kinds of bitumen in one batch.
  const { qcRequestId, batchId } = DB.saveBatch({
    isSubmit: true, line: 'Line 2', grade: 'One', outputTankId: output, bitumenTankId: vg10, bitumenQty: 10, bitumenTemp: 170, soapPh: 0, blendTemp: 180, mixTime: 90,
    containers: [{ capacityKg: 20800, count: 1 }], startTime: '', endTime: '', remarks: '', items: [{ material: 'Bitumen VG30', qty: 10000, unit: 'kg' }, { material: 'SBS', qty: 800, unit: 'kg' }]
  });
  assert.deepEqual([vg10, vg30, sbs].map(level), [10, 10, 1.2]);
  DB.reopenBatch(batchId, 'M');
  assert.deepEqual([vg10, vg30, sbs].map(level), [20, 20, 2], 'taking it back returns each to its store');
  assert.ok(qcRequestId);
});

test('editing: a tank cannot become smaller than what it holds, and a used product keeps its line and grade', async () => {
  const { DB } = await initializedEnv();
  const tank = DB.getTanks()[0];
  const form = { id: tank.id, name: 'Renamed', capacity: tank.capacity_mt + 5, reorderPct: 12, category: 'diesel' };
  DB.saveTank(form);
  assert.deepEqual([{ ...tank, name: 'Renamed', capacity_mt: tank.capacity_mt + 5, reorder_pct: 12 }], [{ ...DB.getTanks()[0] }], 'what it holds and its stock stay');
  assert.throws(() => DB.saveTank({ ...form, capacity: 1 }), /The capacity cannot be less/);
  assert.throws(() => DB.saveTank({ ...form, id: 999 }), /not found/);
  const p = DB.getProducts()[0];
  DB.saveProduct({ ...p, name: 'New name', rate: 5 });
  assert.deepEqual([DB.getProducts()[0].name, DB.getProducts()[0].rate], ['New name', 5]);
  assert.throws(() => DB.saveProduct({ ...p, grade: 'Other' }), /already used/);
  const water = rows("SELECT * FROM products WHERE code = 'WATER'")[0];
  assert.throws(() => DB.saveProduct({ ...p, id: water.id }), /not found/);
  const { productId } = DB.saveProduct({ line: 'Line 1', name: 'Unused', grade: 'U', rate: '', hsn: '' });
  DB.saveProduct({ id: productId, line: 'Line 3', name: 'Unused', grade: 'U3', rate: '', hsn: '' });
  assert.deepEqual(DB.getProducts().at(-1).tank_category, 'finished_polymer');
});

test('invoice numbers follow the series of the plant, also past 99 and in a new financial year', () => {
  const { DB } = openEnv(newFile(), { demo: false });
  const add = (no) => run("INSERT INTO invoices (invoice_no, customer_id, invoice_date, due_date, created_at) VALUES (?, 1, '2026-12-30', '2026-12-30', '2026-12-30 10:00')", [no]);
  assert.equal(DB.nextInvoiceNo(), 'PSBPL/26-27/06', 'after the five written outside the ERP');
  add('PSBPL/26-27/99');
  assert.equal(DB.nextInvoiceNo(), 'PSBPL/26-27/100');
  add('PSBPL/26-27/100');
  assert.equal(DB.nextInvoiceNo(), 'PSBPL/26-27/101');
  DB.setClock(Date.UTC(2027, 3, 1, 9));
  assert.equal(DB.nextInvoiceNo(), 'PSBPL/27-28/01');
  DB.setClock(null);
});

test('from empty: a tank and a product set a line up, and material goes from the receipt to the sale', () => {
  const { DB } = openEnv(newFile(), { demo: false });
  const { tankId: bitumen } = DB.saveTank({ name: ' Bitumen  tank ', category: 'bitumen', capacity: '100', reorderPct: '25' });
  const { tankId: output } = DB.saveTank({ name: 'Emulsion tank', category: 'finished_emulsion', capacity: 80, reorderPct: 0 });
  const { productId } = DB.saveProduct({ line: 'Line 1', name: 'Emulsion RS-1', grade: 'RS', rate: 38500, hsn: '27150090' });
  run("INSERT INTO suppliers (name, code) VALUES ('S', 'S')");
  assert.deepEqual(DB.getTanks().map((t) => [t.name, t.capacity_mt, t.current_mt, t.reorder_pct, t.unit]), [['Bitumen tank', 100, 0, 25, 'MT'], ['Emulsion tank', 80, 0, 0, 'MT']]);
  const approve = (requestId) => DB.decideQc({ role: 'QC', requestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  DB.saveReceipt({ isConfirm: true, material: 'Bitumen VG10', supplierId: 1, challanNo: 'C', vehicleNo: 'V', challanQty: 10, grossKg: 20000, tareKg: 10000, rate: 48500, freight: 0, tax: 0, remarks: '' });
  approve(DB.getQcRequests().purchase[0].id);
  const batch = DB.saveBatch({
    isSubmit: true, line: 'Line 1', grade: 'RS', outputTankId: output, bitumenTankId: bitumen, bitumenQty: 2, bitumenTemp: 142, soapPh: 2, blendTemp: 0, mixTime: 0,
    containers: [{ capacityKg: 200, count: 10 }], startTime: '', endTime: '', remarks: '', items: []
  });
  approve(batch.qcRequestId);
  assert.deepEqual(DB.getTanks().map((t) => t.current_mt), [8, 2]);
  assert.equal(DB.getProducts()[0].id, productId);
});

test('a tank or product that makes no sense is refused, and nothing is saved', async () => {
  const { DB } = await initializedEnv();
  const before = [DB.getTanks(), DB.getProducts()];
  const tank = { name: 'T', category: 'bitumen', capacity: 10, reorderPct: 20 };
  for (const [over, why] of [
    [{ name: ' ' }, /name/], [{ name: 'bitumen TANK 1' }, /already a tank/], [{ category: 'charge' }, /what the tank holds/], [{ capacity: '' }, /more than 0/],
    [{ capacity: -1 }, /negative/], [{ capacity: 1e6 }, /at most/], [{ reorderPct: 101 }, /at most 100/]
  ]) assert.throws(() => DB.saveTank({ ...tank, ...over }), why);
  const product = { line: 'Line 2', name: 'PMB new', grade: 'PMB N', rate: 1, hsn: '' };
  for (const [over, why] of [
    [{ line: 'Line 9' }, /Select the line/], [{ name: '' }, /name is missing/], [{ grade: '' }, /grade is missing/], [{ grade: 'pmb 40' }, /already a product/],
    [{ name: 'Water' }, /already a product/], [{ rate: -1 }, /negative/], [{ rate: 'x' }, /must be a number/], [{ hsn: '123' }, /4, 6 or 8 digits/]
  ]) assert.throws(() => DB.saveProduct({ ...product, ...over }), why);
  assert.deepEqual([DB.getTanks(), DB.getProducts()], before);
  DB.saveTank({ ...tank, name: 'Diesel tank 2', category: 'diesel', capacity: 5000 });
  assert.deepEqual([DB.getTanks().at(-1).capacity_mt, DB.getTanks().at(-1).unit], [5, 'L'], 'litres are kept as thousands');
});

test('with two finished tanks, a sale can take from both', async () => {
  const { DB } = await initializedEnv();
  const { tankId } = DB.saveTank({ name: 'Emulsion tank 2', category: 'finished_emulsion', capacity: 80, reorderPct: 0 });
  run("UPDATE tanks SET current_mt = 5 WHERE category = 'finished_emulsion'");
  run('UPDATE tanks SET current_mt = 3 WHERE id = ?', [tankId]);
  const sell = (qty) => DB.saveChallan({ customerId: 1, dcDate: plantDate(), vehicleNo: 'V', dispatch: true, items: [{ productId: 1, qty, rate: 1 }] });
  assert.throws(() => sell(8.5), /8\.50 MT needed, 8\.00 MT available/);
  sell(6);
  assert.deepEqual(rows("SELECT current_mt AS mt FROM tanks WHERE category = 'finished_emulsion' ORDER BY id").map((t) => t.mt), [0, 2]);
});

test('with two finished tanks, a return can go into both, and is refused when both are too full', async () => {
  const { DB } = await initializedEnv();
  run("DELETE FROM qc_requests WHERE status = 'Pending'"); // so nothing holds space in the tanks
  const { tankId } = DB.saveTank({ name: 'Emulsion tank 2', category: 'finished_emulsion', capacity: 10, reorderPct: 0 });
  run("UPDATE tanks SET capacity_mt = 10, current_mt = 9 WHERE category = 'finished_emulsion'");
  const levels = () => rows("SELECT current_mt AS mt FROM tanks WHERE category = 'finished_emulsion' ORDER BY id").map((t) => t.mt);
  const { invoiceId } = DB.createInvoice({ customerId: 1, invoiceDate: plantDate(), dueDate: plantDate(), issue: true, items: [{ productId: 1, qty: 12, rate: 1 }] });
  assert.deepEqual(levels(), [0, 6]);
  const giveBack = () => DB.createSalesReturn({ invoiceId, restock: true, items: [{ productId: 1, qty: 12 }] });
  run('UPDATE tanks SET current_mt = 9 WHERE id = ?', [tankId]);
  assert.throws(giveBack, /Not enough free space/);
  assert.deepEqual(levels(), [0, 9], 'nothing changed');
  run('UPDATE tanks SET current_mt = 6 WHERE id = ?', [tankId]);
  giveBack();
  assert.deepEqual(levels(), [10, 8]);
});

test('deleting: what no entry uses goes, what is used or not empty stays', async () => {
  const { DB } = await initializedEnv();
  const before = [DB.getTanks(), DB.getProducts(), DB.getSuppliers(), DB.materialNames()];
  const { tankId } = DB.saveTank({ name: 'T', category: 'polymer', capacity: 5, reorderPct: 0 });
  const { productId } = DB.saveProduct({ line: 'Line 1', name: 'P', grade: 'G', rate: '', hsn: '' });
  const { supplierId } = DB.saveSupplier({ name: 'S', code: '' });
  const { materialId } = DB.saveMaterial({ name: 'M', tank: 'chemical' });
  DB.deleteTank(tankId); DB.deleteProduct(productId); DB.deleteSupplier(supplierId); DB.deleteMaterial(materialId);
  assert.deepEqual([DB.getTanks(), DB.getProducts(), DB.getSuppliers(), DB.materialNames()], before);
  assert.throws(() => DB.deleteTank(tankId), /not found/);
  assert.throws(() => DB.deleteMaterial(undefined), /not found/, 'bitumen, water and diesel have no id');
  assert.throws(() => DB.deleteProduct(rows("SELECT id FROM products WHERE code = 'WATER'")[0].id), /not found/);
  const [tank] = DB.getTanks();
  assert.throws(() => DB.deleteTank(tank.id), /still holds/);
  run('UPDATE tanks SET current_mt = 0 WHERE id = ?', [tank.id]);
  assert.throws(() => DB.deleteTank(tank.id), /used in entries/);
  assert.throws(() => DB.deleteProduct(DB.getProducts()[0].id), /used in entries/);
  assert.throws(() => DB.deleteSupplier(DB.getSuppliers()[0].id), /used in entries/);
});

test('renaming: a supplier, and a material also in the entries that use it', () => {
  const { DB } = openEnv(newFile(), { demo: false });
  const { supplierId } = DB.saveSupplier({ name: 'One', code: 'O' });
  DB.saveSupplier({ name: 'Two', code: '' });
  DB.saveSupplier({ id: supplierId, name: 'ONE', code: 'X' });
  assert.throws(() => DB.saveSupplier({ id: supplierId, name: 'two', code: '' }), /already/);
  assert.deepEqual(DB.getSuppliers().map((s) => [s.name, s.code]), [['ONE', 'X'], ['Two', 'Two']]);
  const { materialId: id } = DB.saveMaterial({ name: 'Emulsifer', tank: 'polymer' });
  DB.saveMaterial({ id, name: 'Emulsifer', tank: 'chemical' });
  assert.throws(() => DB.saveMaterial({ name: 'Bitumen', tank: 'chemical' }), /already/, 'a name the program knows as tonnes');
  DB.saveTank({ name: 'Store', category: 'chemical', capacity: 20, reorderPct: 0 });
  DB.saveReceipt({ isConfirm: true, material: 'Emulsifer', supplierId, challanNo: 'C', vehicleNo: 'V', challanQty: 1, grossKg: 2000, tareKg: 1000, rate: 5, freight: 0, tax: 0, remarks: '' });
  assert.throws(() => DB.deleteMaterial(id), /used in entries/);
  assert.throws(() => DB.saveMaterial({ id, name: 'Emulsifer', tank: 'polymer' }), /where it is stored/);
  DB.saveMaterial({ id, name: 'Emulsifier', tank: 'chemical' });
  DB.decideQc({ role: 'QC', requestId: DB.getQcRequests().purchase[0].id, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
  assert.equal(DB.availableStock('Emulsifier'), 1000);
  assert.deepEqual(rows('SELECT material FROM goods_receipts').map((r) => r.material), ['Emulsifier']);
});
