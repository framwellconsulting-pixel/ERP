// Mistakes that showed no error: a figure was simply wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rows, run } from '../storage/db.js';
import { initializedEnv, newFile, openEnv, plantDate } from './helpers/env.mjs';

const invoice = (over = {}) => ({ customerId: 1, invoiceDate: plantDate(), dueDate: plantDate(), issue: true, items: [{ productId: 1, qty: 10, rate: 40000 }], ...over });
const fill = () => run("UPDATE tanks SET current_mt = 60 WHERE category = 'finished_emulsion'");
// A plant of its own: VG10, VG30, chemicals and one PMB grade.
function plant() {
  const { DB } = openEnv(newFile(), { demo: false });
  const tank = (name, category) => DB.saveTank({ name, category, capacity: 400, reorderPct: 0 }).tankId;
  const tanks = { vg10: tank('VG10', 'bitumen'), vg30: tank('VG30', 'bitumen_other'), store: tank('Store', 'chemical'), out: tank('Out', 'finished_pmb') };
  DB.saveProduct({ line: 'Line 2', name: 'PMB', grade: 'G', rate: '', hsn: '' });
  DB.saveMaterial({ name: 'Bitumen VG30', tank: 'bitumen_other' });
  DB.saveMaterial({ name: 'Acid', tank: 'chemical' });
  const { supplierId } = DB.saveSupplier({ name: 'S', code: '' });
  const receive = (material, kg, rate = 10) => {
    const saved = DB.saveReceipt({ isConfirm: true, material, supplierId, challanNo: 'C', vehicleNo: 'V', challanQty: kg / 1000, grossKg: kg + 1000, tareKg: 1000, rate, freight: 0, tax: 0, remarks: '' });
    DB.decideQc({ role: 'QC', requestId: saved.qcRequestId, decision: 'Approved', remarks: 'ok', fileName: 'a.pdf' });
    return saved;
  };
  const batch = (bitumenQty, over = {}) => DB.saveBatch({
    isSubmit: true, line: 'Line 2', grade: 'G', outputTankId: tanks.out, bitumenTankId: tanks.vg10, bitumenQty, bitumenTemp: 170, soapPh: 0, blendTemp: 180, mixTime: 90,
    containers: [{ capacityKg: 100, count: 1 }], startTime: '', endTime: '', remarks: '', items: [], ...over
  });
  return { DB, tanks, supplierId, receive, batch };
}

test('a line without a quantity is refused by name on invoices, challans and purchase orders', async () => {
  const { DB } = await initializedEnv();
  fill();
  const [hcl] = rows("SELECT id FROM products WHERE code = 'HCL'");
  const items = [{ productId: 1, qty: 1, rate: 40000 }, { productId: hcl.id, qty: 0, rate: 15 }];
  const before = rows('SELECT COUNT(*) AS n FROM invoices')[0].n;
  assert.throws(() => DB.createInvoice(invoice({ items })), /above 0 for HCl, or remove the line/);
  assert.throws(() => DB.saveChallan({ customerId: 1, dcDate: plantDate(), vehicleNo: 'V', dispatch: true, items: [items[0], { productId: 2, qty: '', rate: 1 }] }), /or remove the line/);
  assert.throws(() => DB.createPurchaseOrders([{ supplierId: 1, material: 'Bitumen', qty: 3, rate: 1 }, { supplierId: 1, material: 'Acid', qty: 0, rate: 1 }], {}), /Acid/);
  assert.equal(rows('SELECT COUNT(*) AS n FROM invoices')[0].n, before);
});

test('credit notes and returns together never credit more than the invoice', async () => {
  const { DB } = await initializedEnv();
  fill();
  const { invoiceId } = DB.createInvoice(invoice());
  const [inv] = rows('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  assert.throws(() => DB.saveCreditNote({ customerId: 1, invoiceId, amount: 1, reason: 'r', date: '2026-01-05' }), /cannot be before/);
  DB.saveCreditNote({ customerId: 1, invoiceId, amount: 20000, reason: 'Rate difference' });
  DB.createSalesReturn({ invoiceId, restock: true, items: [{ productId: 1, qty: 10 }] });
  const credits = rows('SELECT total FROM credit_notes WHERE invoice_id = ?', [invoiceId]).map((c) => c.total);
  assert.equal(credits.reduce((a, b) => a + b), inv.total);
});

test('an invoice number belongs to the year of the invoice date', () => {
  const { DB } = openEnv(newFile(), { demo: false });
  run("INSERT INTO invoices (invoice_no, customer_id, invoice_date, due_date, created_at) VALUES ('PSBPL/26-27/06', 1, '2027-03-30', '2027-03-30', '2027-03-30 10:00')");
  DB.setClock(Date.UTC(2027, 3, 1, 9));
  assert.deepEqual([DB.nextInvoiceNo('2027-03-31'), DB.nextInvoiceNo('2027-04-01'), DB.nextInvoiceNo()], ['PSBPL/26-27/07', 'PSBPL/27-28/01', 'PSBPL/27-28/01']);
  DB.setClock(null);
});

test('one rate per product, also on the invoice of a challan; a draft invoice shows on its challan', async () => {
  const { DB } = await initializedEnv();
  fill();
  const { dcId } = DB.saveChallan({ customerId: 1, dcDate: plantDate(), vehicleNo: 'V', dispatch: true, items: [{ productId: 1, qty: 7, rate: 40000 }, { productId: 1, qty: 3, rate: 40000 }] });
  const items = [{ productId: 1, qty: 7, rate: 41000 }, { productId: 1, qty: 3, rate: 40000 }];
  assert.throws(() => DB.createInvoice(invoice({ dcId, items })), /rate/);
  DB.createInvoice(invoice({ dcId, issue: false, items: items.map((it) => ({ ...it, rate: 41000 })) }));
  assert.equal(DB.getChallans().find((d) => d.id === dcId).invoice_status, 'Draft');
});

test('an older screen cannot overwrite a batch draft that was changed since', () => {
  const { DB, batch } = plant();
  const { batchId: draftId } = batch(2, { isSubmit: false });
  const opened = DB.getBatchContext('Line 2', draftId).draft.edits;
  batch(3, { isSubmit: false, draftId, draftEdits: opened });
  assert.throws(() => batch(2, { draftId, draftEdits: opened }), /changed by someone else/);
  assert.equal(DB.getBatchContext('Line 2', draftId).draft.bitumen_qty_mt, 3);
  batch(4, { isSubmit: false, draftId, draftEdits: opened + 1 });
});

test('VG30 counts as bitumen, not as an additive', () => {
  const { DB, receive, batch } = plant();
  receive('Bitumen VG10', 50000); receive('Bitumen VG30', 50000); receive('Acid', 2000);
  batch(1, { items: [{ material: 'Bitumen VG30', qty: 20000, unit: 'kg' }, { material: 'Acid', qty: 1000, unit: 'kg' }] });
  const data = DB.getDashboardData('today');
  assert.deepEqual([data.batches[0].bitumen_qty_mt, data.batches[0].additives_kg, data.metrics.at(-1).bitumen_consumed_mt], [21, 1000, 21]);
  assert.equal(DB.getDailyReport().produced.bitumen, 21);
});

test('a lot that is used up makes way for the next one on the form', () => {
  const { DB, tanks, receive, batch } = plant();
  receive('Bitumen VG10', 20000, 40000); receive('Bitumen VG10', 20000, 52000);
  [6.6, 6.6, 6.8].forEach((qty) => batch(qty));
  assert.equal(DB.getBatchContext('Line 2').bitumenTankLots[tanks.vg10].landed_rate, 52000);
});

test('two receipts with the same last three digits on one day get different lot numbers', () => {
  const { DB, supplierId, receive } = plant();
  const draft = { material: 'Bitumen VG10', supplierId, challanNo: 'C', vehicleNo: 'V', challanQty: 1, grossKg: 2000, tareKg: 1000, rate: 1, freight: 0, tax: 0, remarks: '' };
  const { grnId } = DB.saveReceipt({ ...draft, isConfirm: false });
  DB.setClock(Date.UTC(2027, 0, 1, 9));
  const first = receive('Bitumen VG10', 1000).lotNo;
  assert.equal(DB.saveReceipt({ ...draft, isConfirm: true, draftId: grnId }).lotNo, `${first}-2`);
  DB.setClock(null);
});

test('a recipe says which material has no rate yet, and the planner takes the supplier of the last receipt', () => {
  const { DB, supplierId, receive } = plant();
  DB.saveSupplier({ name: 'A first by name', code: '' });
  receive('Bitumen VG10', 10000, 48000);
  const { bomId } = DB.saveBom({ name: 'B', productId: DB.getProducts()[0].id, outputQty: 1, components: [{ material: 'Bitumen VG10', qty: 1 }, { material: 'Acid', qty: 5 }] });
  assert.deepEqual(DB.getBoms()[0].missingRates, ['Acid']);
  assert.deepEqual(DB.planRequirements([{ bomId, qty: 100 }]).map((r) => r.supplierId), [supplierId, null]);
});
