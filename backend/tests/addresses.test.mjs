// Bill to and ship to on customers, challans and invoices, and the GST that follows from them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GST_STATE_CODES } from '../../shared/plant.js';
import { initializedEnv, openEnv, plantDate, snapshotOf } from './helpers/env.mjs';

const today = plantDate();
const PUNE = { name: 'Head office', address: '1 Main Road', city: 'Pune', state: 'Uttar Pradesh', gstin: '09AABCD1234E1Z5' };
const SURAT = { name: 'Surat site', address: 'NH-48', city: 'Surat', state: 'Gujarat', gstin: '24AABCD1234E1Z5' };
const items = [{ productId: 1, qty: 1, rate: 10000 }];
const challan = (DB, over = {}) => DB.saveChallan({ customerId: 1, dcDate: today, vehicleNo: 'MH-12', dispatch: true, items, ...over });
const invoice = (DB, over = {}) => DB.createInvoice({ customerId: 1, invoiceDate: today, dueDate: today, items, issue: false, ...over });
const taxOf = (doc) => [doc.cgst, doc.sgst, doc.igst];
const INTRA = [900, 900, 0];
const INTER = [0, 0, 1800];
const customerOf = (DB, id) => DB.getSalesContext().customers.find((c) => c.id === id);
const challanOf = (DB, id) => DB.getSalesContext().challans.find((d) => d.id === id);
const edit = (DB, id, over) => {
  const c = customerOf(DB, id);
  return DB.saveCustomer({ id, ...c.bill_to, termsDays: c.terms_days, phone: c.phone, shipTo: c.ship_to, ...over });
};

test('GST follows the bill to state, wherever the goods go', async () => {
  const { DB } = await initializedEnv();
  const a = DB.getInvoice(invoice(DB, { billTo: PUNE, shipTo: SURAT }).invoiceId);
  assert.deepEqual(taxOf(a), INTRA);
  assert.deepEqual([a.bill_to, a.ship_to], [PUNE, SURAT]);
  const b = invoice(DB, { billTo: SURAT, shipTo: PUNE });
  assert.deepEqual(taxOf(DB.getInvoice(b.invoiceId)), INTER);
  DB.issueInvoice(b.invoiceId);
  assert.deepEqual(taxOf(DB.getInvoice(b.invoiceId)), INTER, 'issuing keeps it');
  const { subscriptionId } = DB.saveSubscription({ customerId: 2, productId: 1, qty: 1, rate: 10000, frequency: 'Monthly', startDate: today });
  const sub = DB.getInvoice(DB.generateSubscriptionInvoice(subscriptionId).invoiceId);
  assert.deepEqual([taxOf(sub), sub.bill_to.state, sub.ship_to.name], [INTER, 'Gujarat', 'Sabarmati Roadways, Surat site']);
});

test('no ship to means the same as bill to; nothing sent means the customer\'s own', async () => {
  const { DB } = await initializedEnv();
  assert.deepEqual(DB.getInvoice(invoice(DB, { billTo: SURAT, shipTo: null }).invoiceId).ship_to, SURAT);
  const plain = challanOf(DB, challan(DB, { customerId: 3 }).dcId);
  assert.equal(plain.bill_to.name, 'Konkan Expressway Builders LLP');
  assert.equal(plain.ship_to.name, 'Konkan Expressway site store');
});

test('an invoice takes over the addresses of its challan, also an extra HCl or water bill, and can change them', async () => {
  const { DB } = await initializedEnv();
  const HCl = DB.getChargeItems()[0].id;
  const make = () => challan(DB, { billTo: SURAT, shipTo: PUNE }).dcId;
  const dcId = make();
  edit(DB, 1, { name: 'Renamed Roads' });
  const extra = DB.getInvoice(invoice(DB, { forDcId: dcId, items: [{ productId: HCl, qty: 10, rate: 1000 }] }).invoiceId);
  const goods = DB.getInvoice(invoice(DB, { dcId }).invoiceId);
  for (const inv of [extra, goods]) assert.deepEqual([inv.bill_to, inv.ship_to, taxOf(inv)], [SURAT, PUNE, INTER]);
  const changed = DB.getInvoice(invoice(DB, { dcId: make(), billTo: PUNE, shipTo: SURAT }).invoiceId);
  assert.deepEqual([changed.bill_to, taxOf(changed), changed.customer_id], [PUNE, INTRA, 1]);
});

test('an extra bill starts from the invoice of the truck\'s goods when there is one, so both carry the same GST', async () => {
  const { DB } = await initializedEnv();
  const { dcId } = challan(DB, { billTo: PUNE });
  const extra = (over) => DB.getInvoice(invoice(DB, { forDcId: dcId, items: [{ productId: DB.getChargeItems()[0].id, qty: 10, rate: 1000 }], ...over }).invoiceId);
  assert.deepEqual(taxOf(extra()), INTRA, 'not invoiced yet: as on the challan');
  invoice(DB, { dcId, billTo: SURAT, shipTo: PUNE });
  const inv = extra();
  assert.deepEqual([inv.bill_to, inv.ship_to, taxOf(inv)], [SURAT, PUNE, INTER]);
  assert.deepEqual(taxOf(extra({ billTo: PUNE })), INTRA, 'and can be changed');
});

test('every state and union territory can be billed, listed in alphabetical order with its GST code', async () => {
  const { DB } = await initializedEnv();
  const states = Object.entries(GST_STATE_CODES);
  const names = states.map(([name]) => name);
  assert.deepEqual(names, [...names].sort());
  assert.deepEqual(states.map(([, code]) => Number(code)).sort((a, b) => a - b), [...Array(38).keys()].map((i) => i + 1).filter((c) => ![25, 28].includes(c)));
  for (const [state, code] of states) {
    const inv = DB.getInvoice(invoice(DB, { billTo: { name: 'Site', state, gstin: `${code}AABCD1234E1Z5` } }).invoiceId);
    assert.equal(inv.bill_to.state, state);
    assert.deepEqual(taxOf(inv), state === 'Uttar Pradesh' ? INTRA : INTER, state);
  }
});

test('a malformed customer id, terms, phone or address field is refused and saves nothing', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const before = snapshotOf(env).tables.customers;
  const fresh = { ...PUNE, name: 'New one', gstin: '' };
  for (const id of ['abc', '', 0, -1, 1.5, true, {}, [1], 999]) assert.throws(() => DB.saveCustomer({ ...fresh, id }), /Customer not found/, JSON.stringify(id));
  for (const termsDays of [-1, 366, 1.5, 'abc']) assert.throws(() => DB.saveCustomer({ ...fresh, termsDays }), /whole number of days from 0 to 365/);
  for (const bad of [{}, ['x'], true]) {
    assert.throws(() => DB.saveCustomer({ ...fresh, termsDays: bad }), /payment terms must be plain text/);
    assert.throws(() => DB.saveCustomer({ ...fresh, phone: bad }), /phone must be plain text/);
    for (const field of Object.keys(PUNE)) {
      assert.throws(() => DB.saveCustomer({ ...fresh, [field]: bad }), new RegExp(`Customer: the ${field} must be plain text`));
      assert.throws(() => DB.saveCustomer({ ...fresh, shipTo: { ...PUNE, [field]: bad } }), new RegExp(`Ship to: the ${field} must be plain text`));
      assert.throws(() => invoice(DB, { billTo: { ...PUNE, [field]: bad } }), new RegExp(`Bill to: the ${field} must be plain text`));
    }
  }
  assert.throws(() => DB.saveCustomer({ ...fresh, phone: '9'.repeat(31) }), /phone can have at most 30 characters/);
  assert.deepEqual(snapshotOf(env).tables.customers, before);
  for (const [termsDays, days] of [[undefined, 30], [null, 30], ['', 30], [0, 0], ['45', 45], [365, 365]]) {
    const { customerId } = DB.saveCustomer({ ...fresh, name: `Terms ${termsDays}`, id: null, termsDays, phone: 98220 });
    assert.deepEqual([customerOf(DB, customerId).terms_days, customerOf(DB, customerId).phone], [days, '98220']);
  }
});

test('addresses can be changed on a draft invoice, which works out the GST again, and are locked once it is issued', async () => {
  const { DB } = await initializedEnv();
  const { invoiceId } = invoice(DB, { billTo: PUNE });
  DB.setInvoiceAddresses(invoiceId, { billTo: SURAT, shipTo: PUNE });
  let inv = DB.getInvoice(invoiceId);
  assert.deepEqual([taxOf(inv), inv.total, inv.ship_to, inv.customer_id], [INTER, 11800, PUNE, 1]);
  DB.setInvoiceAddresses(invoiceId, { billTo: PUNE, shipTo: null });
  inv = DB.getInvoice(invoiceId);
  assert.deepEqual([taxOf(inv), inv.ship_to], [INTRA, PUNE]);
  assert.throws(() => DB.setInvoiceAddresses(invoiceId, {}), /Bill to: enter the name/);
  DB.issueInvoice(invoiceId);
  assert.throws(() => DB.setInvoiceAddresses(invoiceId, { billTo: SURAT }), /no longer be changed/);
  assert.deepEqual(DB.getInvoice(invoiceId), { ...inv, status: 'Unpaid', display_status: 'Unpaid' });
  assert.throws(() => DB.setInvoiceAddresses(999999, { billTo: SURAT }), /not found/);
});

test('addresses can be changed on a challan until it is invoiced', async () => {
  const { DB } = await initializedEnv();
  const { dcId } = challan(DB, { dispatch: false });
  const change = (billTo) => DB.setChallanAddresses(dcId, { billTo });
  change(SURAT);
  DB.setChallanStatus(dcId, 'Dispatched');
  change(PUNE);
  DB.setChallanStatus(dcId, 'Delivered');
  change(SURAT);
  assert.deepEqual([challanOf(DB, dcId).bill_to, challanOf(DB, dcId).customer_id], [SURAT, 1]);
  invoice(DB, { dcId });
  assert.throws(() => change(PUNE), /no longer be changed/);
  const cancelled = challan(DB, { dispatch: false }).dcId;
  DB.setChallanStatus(cancelled, 'Cancelled');
  assert.throws(() => DB.setChallanAddresses(cancelled, { billTo: PUNE }), /no longer be changed/);
});

test('the server checks both blocks itself', async () => {
  const { DB } = await initializedEnv();
  const bad = [
    [{ name: ' ' }, /name/], [{ state: '' }, /state/], [{ state: 'uttar pradesh' }, /state/], [{ state: 'toString' }, /state/], [{ gstin: '09ABC' }, /15 characters/],
    [{ gstin: SURAT.gstin }, /does not belong to Uttar Pradesh/], [{ address: 'x'.repeat(301) }, /at most 300/]
  ];
  const { invoiceId } = invoice(DB);
  const { dcId } = challan(DB, { dispatch: false });
  const savers = [(a) => invoice(DB, a), (a) => challan(DB, a), (a) => DB.setInvoiceAddresses(invoiceId, a), (a) => DB.setChallanAddresses(dcId, a)];
  for (const [change, message] of bad) {
    const block = { ...PUNE, ...change };
    for (const save of savers) {
      assert.throws(() => save({ billTo: block, shipTo: PUNE }), message);
      assert.throws(() => save({ billTo: PUNE, shipTo: block }), message);
      assert.throws(() => save({ billTo: PUNE, shipTo: block }), /^Error: Ship to: /);
    }
    assert.throws(() => DB.saveCustomer({ ...PUNE, name: 'New one', gstin: '', shipTo: block }), message);
    if (!change.name) assert.throws(() => DB.saveCustomer({ ...PUNE, name: 'New one', gstin: '', ...change }), message);
  }
  assert.throws(() => invoice(DB, { shipTo: PUNE }), /Bill to/, 'a ship to alone is not silently dropped');
});

test('a customer can be edited; saved documents, and who owes the money, stay as they were', async () => {
  const { DB } = await initializedEnv();
  const { invoiceId } = invoice(DB, { issue: true });
  const { dcId } = challan(DB);
  const before = [DB.getInvoice(invoiceId), challanOf(DB, dcId)];
  const owed = customerOf(DB, 1).outstanding;
  edit(DB, 1, {}); // saved without a change: it is not its own duplicate
  edit(DB, 1, { ...SURAT, name: 'Deccan Gujarat', shipTo: null, termsDays: 0 });
  const c = customerOf(DB, 1);
  assert.deepEqual([c.name, c.state, c.address, c.terms_days, c.ship_to], ['Deccan Gujarat', 'Gujarat', 'NH-48', 0, c.bill_to]);
  assert.equal(c.outstanding, owed);
  assert.equal(DB.getSalesContext().customers.length, 8);
  const after = [DB.getInvoice(invoiceId), challanOf(DB, dcId)];
  after.forEach((doc, i) => assert.deepEqual([doc.bill_to, doc.ship_to, doc.total], [before[i].bill_to, before[i].ship_to, before[i].total]));
  assert.deepEqual(taxOf(DB.getInvoice(invoice(DB).invoiceId)), INTER, 'new documents use the new state');
  assert.throws(() => edit(DB, 1, { gstin: customerOf(DB, 2).gstin }), /already in the customer list/);
  assert.throws(() => edit(DB, 3, { name: 'western ghats paving co.' }), /already in the customer list/);
  assert.throws(() => DB.saveCustomer({ id: 999, ...PUNE }), /not found/);
});

test('a credit note has the same kind of GST as its invoice, also after the customer moved', async () => {
  const { DB } = await initializedEnv();
  const credit = (cnNo) => taxOf(DB.getSalesContext().creditNotes.find((n) => n.cn_no === cnNo));
  const two = [{ ...items[0], qty: 2 }];
  const home = invoice(DB, { issue: true, items: two }).invoiceId; // customer 1 is in Uttar Pradesh
  const away = invoice(DB, { issue: true, items: two, billTo: SURAT }).invoiceId;
  edit(DB, 1, { ...SURAT, name: 'Deccan Gujarat' });
  for (const [invoiceId, tax] of [[home, INTRA], [away, INTER]]) {
    assert.deepEqual(credit(DB.saveCreditNote({ customerId: 1, invoiceId, amount: 10000, reason: 'Rate' }).cnNo), tax);
    assert.deepEqual(credit(DB.createSalesReturn({ invoiceId, items: [{ productId: 1, qty: 1 }] }).cnNo), tax);
  }
  assert.deepEqual(credit(DB.saveCreditNote({ customerId: 1, amount: 10000, reason: 'Goodwill' }).cnNo), INTER, 'without an invoice: the customer\'s state');
  const draft = invoice(DB).invoiceId;
  assert.throws(() => DB.saveCreditNote({ customerId: 1, invoiceId: draft, amount: 10, reason: 'x' }), /still a draft/);
});

test('documents from before the addresses are filled once from their customer, and nothing else is touched', async () => {
  const env = await initializedEnv();
  env.DB.saveChallan({ customerId: 1, dcDate: today, items }); // a change, so the demo is kept
  env.use();
  for (const [table, columns] of [['customers', ['address', 'ship_to']], ['delivery_challans', ['bill_to', 'ship_to']], ['invoices', ['bill_to', 'ship_to']]]) {
    columns.forEach((c) => env.handle.exec(`ALTER TABLE ${table} DROP COLUMN ${c}`));
  }
  const old = snapshotOf(env).tables;
  const { DB } = await initializedEnv(env.file);
  const upgraded = snapshotOf(env).tables;
  const customers = Object.fromEntries(old.customers.map((c) => [c.id, c]));
  for (const table of ['delivery_challans', 'invoices']) {
    upgraded[table].forEach(({ bill_to: bill, ship_to: ship, ...rest }, i) => {
      assert.deepEqual(rest, { ...old[table][i] });
      const c = customers[rest.customer_id];
      assert.deepEqual(JSON.parse(bill), { name: c.name, address: '', city: c.city, state: c.state, gstin: c.gstin });
      assert.equal(ship, bill);
    });
  }
  for (const table of Object.keys(old)) if (!['customers', 'delivery_challans', 'invoices'].includes(table)) assert.deepEqual(upgraded[table], old[table], table);

  // A block someone left partly blank, and a customer edited since, change nothing at the next start.
  const { invoiceId } = invoice(DB, { billTo: { name: 'Cash buyer', state: 'Goa' } });
  edit(DB, 1, { ...SURAT, name: 'Moved' });
  const saved = snapshotOf(env).tables;
  const again = openEnv(env.file);
  assert.deepEqual(snapshotOf(again).tables, saved);
  assert.deepEqual(again.DB.getInvoice(invoiceId).bill_to, { name: 'Cash buyer', address: '', city: '', state: 'Goa', gstin: '' });
});
