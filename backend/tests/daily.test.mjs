// HCl and water on invoices, the truck list and the daily report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { initializedEnv, newFile, openEnv, plantDate } from './helpers/env.mjs';

const today = plantDate();
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} expected ${expected}, got ${actual}`);
const emulsion = (DB) => DB.getSalesContext().finishedStock.finished_emulsion;
const truckOf = (DB, dcId) => DB.getSalesContext().trucks.find((t) => t.dc_id === dcId);
const challan = (DB, over = {}) => DB.saveChallan({
  customerId: 1, dcDate: today, vehicleNo: 'MH-12-TEST', dispatch: true, items: [{ productId: 1, qty: 2, rate: 38500 }], ...over
});
const invoice = (DB, over = {}) => DB.createInvoice({ customerId: 1, invoiceDate: today, dueDate: today, issue: true, ...over });
const chargesOf = (DB) => Object.fromEntries(DB.getSalesContext().charges.map((c) => [c.grade, c.id]));

// ---------------------------------------------------------------- HCl and water

test('HCl and water are billed with GST, move no stock and never count as tonnes', async () => {
  const { DB } = await initializedEnv();
  const { HCl, Water } = chargesOf(DB);
  const before = { stock: emulsion(DB), tanks: DB.getInventory().tanks, mt: DB.salesSummary().dispatchedTodayMt };
  const { invoiceId, totals } = invoice(DB, { items: [{ productId: HCl, qty: 150, rate: 45.5 }, { productId: Water, qty: 6000, rate: 0.35 }] });
  near(totals.subtotal, 6825 + 2100);
  near(totals.total, 8925 * 1.18);
  assert.deepEqual(DB.getInventory().tanks, before.tanks);
  near(DB.salesSummary().dispatchedTodayMt, before.mt, 'dispatched today');
  const inv = DB.getInvoice(invoiceId);
  assert.deepEqual(inv.items.map((i) => i.unit), ['kg', 'L']);
  assert.equal(inv.qty_mt, 0);
  assert.deepEqual(inv.returnable, [], 'they cannot come back as goods');

  const mixed = invoice(DB, { items: [{ productId: 1, qty: 1.5, rate: 38500 }, { productId: HCl, qty: 80, rate: 45 }] });
  near(emulsion(DB), before.stock - 1.5, 'only the goods leave the tank');
  assert.equal(DB.getInvoice(mixed.invoiceId).qty_mt, 1.5);
  assert.deepEqual(DB.getInvoice(mixed.invoiceId).returnable.map((r) => r.productId), [1]);
  const draft = invoice(DB, { issue: false, items: [{ productId: HCl, qty: 10, rate: 45 }] });
  DB.issueInvoice(draft.invoiceId);
  near(emulsion(DB), before.stock - 1.5, 'issuing a draft for HCl moves nothing');
});

test('HCl and water are only for invoices, and need a rate', async () => {
  const { DB } = await initializedEnv();
  const { HCl } = chargesOf(DB);
  const items = [{ productId: HCl, qty: 10, rate: 45 }];
  assert.throws(() => challan(DB, { items }), /HCl can only be billed on an invoice/);
  assert.throws(() => DB.saveSubscription({ customerId: 1, productId: HCl, qty: 1, rate: 1, frequency: 'Monthly', startDate: today }), /Select a product/);
  assert.throws(() => DB.saveBom({ name: 'X', productId: HCl, outputQty: 1, components: [{ material: 'Bitumen', qty: 1 }] }), /Select an item/);
  assert.throws(() => invoice(DB, { items: [{ productId: HCl, qty: 10, rate: 0 }] }), /rate above/);
  assert.ok(!DB.getProducts().some((p) => p.id === HCl));
});

test('a new item is saved once, and billed like HCl on later invoices', async () => {
  const { DB } = await initializedEnv();
  const { itemId } = DB.saveChargeItem({ name: '  Loading   charge ', unit: 'Trip', rate: '1500', hsn: '996719' });
  const item = DB.getSalesContext().charges.find((c) => c.id === itemId);
  assert.deepEqual([item.name, item.unit, item.rate, item.hsn], ['Loading charge', 'Trip', 1500, '996719']);
  assert.ok(!DB.getProducts().some((p) => p.id === itemId), 'not a product of a line');
  const tanks = DB.getInventory().tanks;
  const inv = DB.getInvoice(invoice(DB, { items: [{ productId: itemId, qty: 2, rate: 1500 }] }).invoiceId);
  assert.deepEqual([inv.items[0].description, inv.items[0].unit, inv.items[0].hsn, inv.subtotal, inv.qty_mt], ['Loading charge', 'Trip', '996719', 3000, 0]);
  assert.deepEqual(DB.getInventory().tanks, tanks);

  const count = DB.getChargeItems().length;
  const refused = (over, why) => assert.throws(() => DB.saveChargeItem({ name: 'Solvent', unit: 'L', rate: '', hsn: '', ...over }), why);
  refused({ name: ' ' }, /name/);
  refused({ name: {} }, /plain text/);
  refused({ name: 'x'.repeat(81) }, /at most 80/);
  for (const name of ['loading CHARGE', 'hcl', 'WATER', DB.getProducts()[0].name]) refused({ name }, /already in the item list/);
  refused({ unit: 'bag' }, /unit/);
  for (const rate of ['-1', 'abc', 'Infinity']) refused({ rate }, /rate/);
  refused({ hsn: '123' }, /HSN/);
  assert.equal(DB.getChargeItems().length, count, 'nothing was saved');
  const solvent = DB.saveChargeItem({ name: 'Solvent', unit: 'L' }).itemId;
  assert.equal(DB.getChargeItems().find((c) => c.id === solvent).rate, 0, 'rate and HSN can be left out');
});

test('HCl can go on the invoice of a challan without changing its goods', async () => {
  const { DB } = await initializedEnv();
  const { HCl } = chargesOf(DB);
  const { dcId } = challan(DB);
  const stock = emulsion(DB);
  const first = invoice(DB, { dcId, items: [{ productId: 1, qty: 99, rate: 38000 }, { productId: HCl, qty: 50, rate: 45 }] });
  const lines = DB.getInvoice(first.invoiceId).items;
  assert.deepEqual(lines.map((i) => [i.product_id, i.qty, i.rate]), [[1, 2, 38000], [HCl, 50, 45]], 'goods as dispatched, HCl as typed');
  near(emulsion(DB), stock);
});

test('a database made before HCl and trucks gets them when it is opened, once', () => {
  const file = newFile();
  const old = openEnv(file, { demo: false });
  old.handle.exec("DELETE FROM products; ALTER TABLE invoices DROP COLUMN for_dc_id");
  const { DB, handle } = openEnv(file, { demo: false });
  openEnv(file, { demo: false });
  assert.deepEqual(DB.getChargeItems().map((c) => c.code), ['HCL', 'WATER']);
  assert.ok(handle.prepare('PRAGMA table_info(invoices)').all().some((c) => c.name === 'for_dc_id'));
});

// ---------------------------------------------------------------- Trucks

test('a truck shows its bill for the goods, its extra bill, and what is paid', async () => {
  const { DB } = await initializedEnv();
  const { HCl } = chargesOf(DB);
  const { dcId, dcNo } = challan(DB);
  assert.equal(truckOf(DB, dcId).status, 'Not billed');

  const extra = invoice(DB, { forDcId: dcId, items: [{ productId: HCl, qty: 100, rate: 50 }] });
  assert.equal(DB.getInvoice(extra.invoiceId).dc_no, dcNo);
  assert.equal(truckOf(DB, dcId).status, 'Not billed', 'the goods are still to be billed');
  near(truckOf(DB, dcId).billed, 5900);
  DB.recordPayment({ invoiceId: extra.invoiceId, amount: 5900, date: today });

  const goods = invoice(DB, { dcId, items: [] });
  let truck = truckOf(DB, dcId);
  assert.deepEqual(truck.invoices.map((i) => i.invoice_no), [extra.invoiceNo, goods.invoiceNo]);
  near(truck.billed, 5900 + goods.totals.total);
  near(truck.paid, 5900);
  near(truck.balance, goods.totals.total);
  assert.equal(truck.status, 'Partially paid');
  assert.equal(truck.vehicle_no, 'MH-12-TEST');
  assert.equal(truck.qty_mt, 2);
  DB.recordPayment({ invoiceId: goods.invoiceId, amount: goods.totals.total, date: today });
  truck = truckOf(DB, dcId);
  assert.equal(truck.status, 'Paid');
  assert.equal(truck.balance, 0);
});

test('an extra bill is refused for goods, for another customer and for a truck that has not left', async () => {
  const { DB } = await initializedEnv();
  const { HCl } = chargesOf(DB);
  const items = [{ productId: HCl, qty: 100, rate: 50 }];
  const { dcId } = challan(DB);
  assert.throws(() => invoice(DB, { forDcId: dcId, items: [{ productId: 1, qty: 1, rate: 38500 }] }), /Only items that are not goods/);
  assert.throws(() => invoice(DB, { forDcId: dcId, customerId: 2, items }), /customer must match/);
  assert.throws(() => invoice(DB, { forDcId: challan(DB, { dispatch: false }).dcId, items }), /not been dispatched/);
});

test('every issued invoice is on exactly one truck, so the list adds up to the receivables', async () => {
  const { DB } = await initializedEnv();
  const { trucks, invoices, summary } = DB.getSalesContext();
  const listed = trucks.flatMap((t) => t.invoices.filter((i) => i.status !== 'Draft').map((i) => i.id));
  assert.equal(new Set(listed).size, listed.length);
  assert.equal(listed.length, invoices.filter((i) => i.status !== 'Draft').length);
  near(Math.round(trucks.reduce((s, t) => s + t.balance, 0) * 100) / 100, summary.receivables);
  assert.ok(trucks.some((t) => t.invoices.length === 2), 'the demo has a truck with an extra bill');
});

// ---------------------------------------------------------------- Daily report

test('the daily report agrees with the lists it is made from', async () => {
  const { DB } = await initializedEnv();
  for (const date of [today, plantDate(-1), plantDate(-9)]) {
    const r = DB.getDailyReport(date);
    const ctx = DB.getSalesContext();
    const batches = DB.getDashboardData('30days').batches.filter((b) => b.created_at.slice(0, 10) === date);
    assert.equal(r.batches.length, batches.length);
    near(r.produced.passed + r.produced.waiting + r.produced.failed, batches.reduce((s, b) => s + b.finished_qty_mt, 0), `output ${date}`);
    near(r.invoiced, ctx.invoices.filter((i) => i.invoice_date === date && i.status !== 'Draft').reduce((s, i) => s + i.total, 0), `invoiced ${date}`);
    near(r.received, ctx.payments.filter((p) => p.payment_date === date && p.mode !== 'Credit note').reduce((s, p) => s + p.amount, 0), `received ${date}`);
  }
  near(DB.getDailyReport(today).dispatchedMt, DB.salesSummary().dispatchedTodayMt, 'dispatched');
  assert.equal(DB.getDailyReport().date, today);
  assert.throws(() => DB.getDailyReport(plantDate(1)), /future/);
  assert.throws(() => DB.getDailyReport('yesterday'), /valid report date/);
});

test('a plant with no entries yet still gets a report', () => {
  const { DB } = openEnv(newFile(), { demo: false });
  const r = DB.getDailyReport();
  assert.deepEqual([r.batches, r.receipts, r.trucks, r.invoices, r.payments, r.tanks], [[], [], [], [], [], []]);
});
