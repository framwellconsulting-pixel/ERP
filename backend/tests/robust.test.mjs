// Entries that make no sense: wrong kinds of values never cause a server fault, and unreasonable ones are refused.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { prepareUsers } from '../models/users.js';
import { rows } from '../storage/db.js';
import { initializedEnv, plantDate } from './helpers/env.mjs';

const today = plantDate();
const block = { name: 'A Ltd', address: '', city: 'Pune', state: 'Uttar Pradesh', gstin: '' };
const line = { productId: 1, qty: 0.5, rate: 38500 };
const invoice = { customerId: 1, invoiceDate: today, dueDate: today, issue: false, vehicleNo: 'V', notes: '', billTo: block, shipTo: block, items: [line] };
const challan = { customerId: 1, dcDate: today, dispatch: false, vehicleNo: 'V', driver: '', notes: '', billTo: block, shipTo: block, items: [line] };
const receipt = {
  isConfirm: false, material: 'Latex', supplierId: 5, challanNo: 'C', vehicleNo: 'V', challanQty: 0.1, grossKg: 12500, tareKg: 12400, rate: 200, freight: 0, tax: 0, remarks: ''
};
const batch = {
  isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 0.1, bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90,
  containers: [{ capacityKg: 50, count: 1 }], startTime: '08:00', endTime: '', remarks: '', items: [{ material: 'Polymer', qty: 1, unit: 'kg' }]
};
const subscription = { customerId: 1, productId: 1, qty: 1, rate: 38000, frequency: 'Monthly', startDate: today, endDate: '', notes: '' };
const bom = { name: 'Robust', productId: 1, outputQty: 10, description: '', components: [{ material: 'Bitumen', qty: 6, scrapPct: 0 }] };
const order = { lines: [{ supplierId: 5, material: 'Latex', qty: 100, rate: 200 }], meta: { expectedDate: today, notes: '' } };

let base;
let server;
let cookie;
let forms;
let issued;
async function send(address, body) {
  const res = await fetch(base + address, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, data: await res.json() };
}
const saved = async (address, body) => {
  const res = await send(address, body);
  assert.equal(res.status, 200, `${address}: ${res.data.error}`);
  return res.data;
};

before(async () => {
  await initializedEnv();
  await prepareUsers({ demo: true });
  server = createApp({ demo: true }).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
  cookie = (await send('/login', { email: 'manager@petrochem.in', password: 'petro123' })).headers.get('set-cookie').split(';')[0];
  issued = (await saved('/invoices', { ...invoice, issue: true })).invoiceId;
  const { cnId } = await saved('/credit-notes', { customerId: 1, amount: 100, reason: 'r' });
  const { subscriptionId } = await saved('/subscriptions', subscription);
  forms = {
    '/customers': { ...block, name: 'Robust', phone: '', termsDays: 30, shipTo: block }, '/items': { name: 'Robust', unit: 'kg', rate: 1, hsn: '' },
    '/invoices': invoice, '/challans': challan, '/payments': { invoiceId: issued, amount: 1, date: today, mode: 'NEFT', reference: '' },
    '/returns': { invoiceId: issued, date: today, reason: '', restock: false, items: [{ productId: 1, qty: 0.1 }] },
    '/credit-notes': { customerId: 1, invoiceId: issued, amount: 1, reason: 'r', date: today }, [`/credit-notes/${cnId}/apply`]: { invoiceId: issued, amount: 1, date: today },
    [`/credit-notes/${cnId}/refund`]: { amount: 1 }, '/subscriptions': subscription, [`/subscriptions/${subscriptionId}/status`]: { status: 'Paused' },
    '/receipts': receipt, '/batches': batch, '/boms': bom, '/boms/plan': { lines: [{ bomId: 1, qty: 5 }] }, '/purchase-orders': order,
    '/dashboards': { name: 'Robust', widgets: [{ type: 'kpi-overdue', size: 1, h: 0 }] }, '/dashboards/default': { id: null },
    '/tanks': { name: 'Robust', category: 'bitumen', capacity: 10, reorderPct: 20 }, '/products': { line: 'Line 1', name: 'Robust', grade: 'R', rate: 1, hsn: '' },
    '/materials': { name: 'Robust', tank: 'chemical' }, '/suppliers': { name: 'Robust', code: 'R' }
  };
});
after(() => { server.close(); server.closeAllConnections(); });

const pathsOf = (value, at = []) => (value && typeof value === 'object'
  ? [...(at.length ? [at] : []), ...Object.keys(value).flatMap((k) => pathsOf(value[k], [...at, k]))] : [at]);
function change(form, path, value) {
  const copy = structuredClone(form);
  let inner = copy;
  path.slice(0, -1).forEach((k) => { inner = inner[k]; });
  inner[path.at(-1)] = value;
  return copy;
}

test('a value of the wrong kind in any field of any form is answered with a message, never with a fault', async () => {
  for (const [address, form] of Object.entries(forms)) {
    const bodies = pathsOf(form).flatMap((path) => [[], [1], {}, { a: 1 }, 'constructor'].map((v) => [`${path.join('.')} = ${JSON.stringify(v)}`, change(form, path, v)]));
    for (const [what, body] of [...bodies, ...['[]', '5', 'null', '"x"', '{'].map((raw) => [raw, raw])]) {
      const { status, data } = await send(address, body);
      assert.ok(status < 500, `${address} ${what}: ${status}`);
      if (status === 400) assert.ok(data.error && !/undefined|\[object|NaN/.test(data.error), `${address} ${what}: ${data.error}`);
    }
  }
});

test('figures, dates and text that cannot be right are refused, and nothing is saved', async () => {
  const refused = async (address, over, why) => {
    const { status, data } = await send(address, { ...forms[address], ...over });
    assert.equal(status, 400, `${address} ${JSON.stringify(over).slice(0, 90)} was accepted`);
    assert.match(data.error, why);
  };
  const items = (over) => ({ items: [{ ...line, ...over }] });
  for (const address of ['/invoices', '/challans']) {
    for (const rate of [1e8, 1e308, '1e999', 'Infinity']) await refused(address, items({ rate }), /rate/i);
    await refused(address, items({ qty: 5000 }), /at most 1,000/);
    await refused(address, { notes: 'x'.repeat(301) }, /at most 300/);
    await refused(address, { vehicleNo: 'x'.repeat(31) }, /at most 30/);
  }
  await refused('/invoices', { dueDate: plantDate(500) }, /one year/);
  await refused('/invoices', { invoiceDate: '2001-01-01' }, /Check the year/);
  await refused('/invoices', { invoiceDate: plantDate(3), dueDate: plantDate(3), issue: true }, /future/);
  await refused('/challans', { dcDate: '2099-12-31' }, /Check the year/);
  await refused('/payments', { date: plantDate(1) }, /future/);
  await refused('/payments', { mode: 'Credit note' }, /how the payment/);
  await refused('/credit-notes', { date: 'abc' }, /valid credit note date/);
  await refused('/credit-notes', { amount: 20000 }, /can still be credited/);
  await refused('/credit-notes', { invoiceId: null, amount: 1e12 }, /at most/);
  await refused('/returns', { items: [{ productId: 1, qty: 0.0004 }] }, /Enter a return quantity/);
  await refused('/returns', { items: [{ productId: 1, qty: -1 }] }, /negative/);
  await refused('/returns', { date: plantDate(-1) }, /before the date of/);
  await refused('/subscriptions', { rate: 1e308 }, /at most/);
  await refused('/subscriptions', { frequency: 'constructor' }, /how often/);
  await refused('/receipts', { rate: 1e15 }, /at most/);
  await refused('/receipts', { challanQty: 'abc' }, /must be a number/);
  await refused('/receipts', { grossKg: 1e9 }, /at most 2,00,000/);
  await refused('/receipts', { isConfirm: true, grossKg: 100, tareKg: 0 }, /tare weight/);
  await refused('/batches', { bitumenTemp: 5000 }, /temperature can be at most 400/);
  await refused('/batches', { soapPh: 15 }, /pH can be at most 14/);
  await refused('/batches', { mixTime: -5 }, /negative/);
  await refused('/batches', { startTime: '25:99' }, /a time such as/);
  await refused('/batches', { items: [{ material: 'Polymer', qty: 'abc' }] }, /must be a number/);
  await refused('/batches', { isSubmit: false, bitumenQty: 1e308 }, /at most/);
  await refused('/purchase-orders', { lines: [{ ...order.lines[0], material: 'Sand' }] }, /from the list/);
  await refused('/purchase-orders', { lines: [{ ...order.lines[0], rate: 0.001 }] }, /rate above/);
  await refused('/boms', { components: [{ material: 'Sand', qty: 1 }] }, /from the list/);
  await refused('/boms', { outputQty: 1e9 }, /at most/);
  await refused('/invoices', { items: Array(201).fill(line) }, /at most 200 rows/);
  await refused('/challans', { dispatch: 'false' }, /dispatch/);
});

test('ordinary entries still go through, and hidden characters are taken out', async () => {
  const { invoiceId } = await saved('/invoices', { ...invoice, notes: '  Deliver\u0000 early  ' });
  assert.equal(rows('SELECT notes FROM invoices WHERE id = ?', [invoiceId])[0].notes, 'Deliver early');
  await saved('/batches', { ...batch, startTime: '', endTime: '9:05', bitumenTemp: 0 });
  await saved('/purchase-orders', { ...order, meta: null });
  await saved('/receipts', { ...receipt, rate: '', freight: null, challanQty: '' });
});

test('lists find the rows of a batch, invoice or order through an index', async () => {
  const { handle } = await initializedEnv();
  [['batch_materials', 'batch_id'], ['invoice_items', 'invoice_id'], ['payments', 'invoice_id'], ['invoices', 'dc_id'], ['dc_items', 'dc_id'],
    ['po_items', 'po_id'], ['goods_receipts', 'po_item_id'], ['bom_components', 'bom_id'], ['qc_requests', 'ref_id']].forEach(([table, column]) => {
    const [plan] = handle.prepare(`EXPLAIN QUERY PLAN SELECT * FROM ${table} WHERE ${column} = 1`).all();
    assert.match(plan.detail, /USING INDEX/, `${table}.${column}`);
  });
});
