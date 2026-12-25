// The API as a browser uses it: logins, what each role may see and do, and files.
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { prepareUsers, saveUser } from '../models/users.js';
import { run, rows } from '../storage/db.js';
import { openFiles } from '../storage/files.js';
import { initializedEnv, newFile, openEnv, plantDate } from './helpers/env.mjs';

let base;
let server;
let filesDir;
const signedIn = {};

async function call(who, method, address, body) {
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}${address}`, {
    method,
    headers: { ...(who ? { Cookie: who } : {}), ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body && !isForm ? JSON.stringify(body) : body
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : await res.text() };
}
const signIn = async (email, password = 'petro123') => {
  const res = await call(null, 'POST', '/login', { email, password });
  return { ...res, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
const as = (role) => (method, address, body) => call(signedIn[role], method, address, body);
const manager = (...a) => as('Manager')(...a);
const operator = (...a) => as('Operator')(...a);
const qc = (...a) => as('QC')(...a);

const receipt = (over = {}) => ({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, grade: 'Standard', tempC: 30, certName: '', tankId: 3, remarks: '', ...over
});
const decision = (over = {}) => {
  const form = new FormData();
  const { file = new File(['%PDF-1.4 lab report'], 'रिपोर्ट 1.pdf', { type: 'text/html' }), ...rest } = over;
  Object.entries({ decision: 'Approved', remarks: 'Within spec ₹ ✓', ...rest }).forEach(([k, v]) => form.set(k, v));
  if (file) form.set('file', file);
  return form;
};

before(async () => {
  const env = await initializedEnv();
  await prepareUsers({ demo: true });
  filesDir = path.join(path.dirname(env.file), 'files');
  openFiles(filesDir);
  server = createApp({ demo: true }).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const role of ['Manager', 'Operator', 'QC']) signedIn[role] = (await signIn(`${role.toLowerCase()}@petrochem.in`)).cookie;
});
after(() => { server.close(); server.closeAllConnections(); });

test('signing in: right details only, and the session is kept out of reach of scripts', async () => {
  const good = await signIn(' Manager@Petrochem.in ');
  assert.deepEqual(good.data, { user: { name: 'V. Deshmukh', email: 'manager@petrochem.in', role: 'Manager' } });
  assert.match(good.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.equal((await signIn('manager@petrochem.in', 'wrong')).status, 401);
  assert.equal((await signIn('nobody@petrochem.in')).status, 401, 'an unknown email is no longer let in');
  assert.equal((await signIn('')).status, 401);
  const saved = JSON.stringify(rows('SELECT * FROM users')) + JSON.stringify(rows('SELECT * FROM sessions'));
  assert.ok(!saved.includes('petro123') && !saved.includes(good.cookie.split('=')[1]), 'neither passwords nor sessions are stored as they are');
});

test('signing out ends the session on the server, and old sessions expire', async () => {
  const { cookie } = await signIn('manager@petrochem.in');
  assert.equal((await call(cookie, 'GET', '/me')).data.user.role, 'Manager');
  await call(cookie, 'POST', '/logout');
  assert.equal((await call(cookie, 'GET', '/me')).data.user, null);
  assert.equal((await call(cookie, 'GET', '/sales')).status, 401);

  const second = (await signIn('manager@petrochem.in')).cookie;
  run('UPDATE sessions SET expires_at = ? WHERE rowid = (SELECT MAX(rowid) FROM sessions)', [Date.now() - 1]);
  assert.equal((await call(second, 'GET', '/sales')).status, 401);
});

test('guessing passwords is slowed down', async () => {
  for (let i = 0; i < 10; i += 1) assert.equal((await signIn('guess@petrochem.in', `try-${i}`)).status, 401);
  assert.equal((await signIn('guess@petrochem.in', 'try-10')).status, 429);
  assert.equal((await signIn('operator@petrochem.in')).status, 200, 'other people are not locked out');
});

test('a new password signs the person out everywhere; unknown roles are refused', async () => {
  await saveUser({ name: 'New Person', email: 'new@petrochem.in', role: 'Operator', password: 'first-password' });
  const { cookie } = await signIn('new@petrochem.in', 'first-password');
  await saveUser({ name: 'New Person', email: 'new@petrochem.in', role: 'QC', password: 'second-password' });
  assert.equal((await call(cookie, 'GET', '/me')).data.user, null);
  assert.equal((await signIn('new@petrochem.in', 'first-password')).status, 401);
  assert.equal((await signIn('new@petrochem.in', 'second-password')).data.user.role, 'QC');
  for (const role of ['toString', '', 'Owner']) await assert.rejects(saveUser({ name: 'X', email: 'x@x.in', role, password: 'long-enough' }), /role must be/);
});

test('every address needs a login, and each role reaches only its own pages', async () => {
  const pages = {
    '/overview': ['Manager', 'Operator'], '/batches/form': ['Manager', 'Operator'], '/receipts/form': ['Manager', 'Operator'],
    '/purchase-orders': ['Manager', 'Operator'], '/boms': ['Manager', 'Operator'], '/qc': ['Manager', 'QC'],
    '/sales': ['Manager'], '/invoices/1': ['Manager'], '/widgets': ['Manager'], '/dashboards': ['Manager'], '/inventory': ['Manager'],
    '/qc/counts': ['Manager', 'Operator', 'QC'], '/diesel': ['Manager', 'Operator'], '/daily-report': ['Manager']
  };
  for (const [address, allowed] of Object.entries(pages)) {
    assert.equal((await call(null, 'GET', address)).status, 401, address);
    for (const role of ['Manager', 'Operator', 'QC']) {
      assert.equal((await as(role)('GET', address)).status, allowed.includes(role) ? 200 : 403, `${role} ${address}`);
    }
  }
  const actions = [['/customers', 'Operator'], ['/payments', 'Operator'], ['/invoices', 'QC'], ['/receipts', 'QC'], ['/batches', 'QC'], ['/boms', 'QC'],
    ['/purchase-orders', 'QC'], ['/demo/reset', 'Operator'], ['/demo/reset', 'QC'], ['/qc/1/decision', 'Operator'], ['/dashboards', 'Operator'], ['/diesel', 'QC']];
  for (const [address, role] of actions) assert.equal((await as(role)('POST', address, {})).status, 403, `${role} ${address}`);
  assert.equal((await manager('GET', '/nothing-here')).status, 404);
});

const COSTS = /rate"|cost|freight|tax"|₹|landed/i;
test('QC is never sent a price', async () => {
  const { data } = await qc('GET', '/qc');
  assert.ok(data.purchase.length && data.production.length);
  assert.ok(data.purchase[0].net_mt >= 0 && data.production[0].finished_qty_mt > 0, 'quantities are there');
  assert.doesNotMatch(Object.keys(data.purchase[0]).concat(Object.keys(data.production[0])).join('" ') + '"', COSTS);
  const batch = (await qc('GET', `/batches/${data.production[0].ref_id}`)).data;
  assert.ok(batch.materials.length && batch.materials[0].qty > 0);
  assert.doesNotMatch(Object.keys(batch.batch).concat(Object.keys(batch.materials[0])).join('" ') + '"', COSTS);

  const full = (await manager('GET', '/qc')).data;
  assert.ok(full.purchase[0].landed_cost_per_unit > 0 && full.production.some((r) => r.cost_per_mt > 0), 'the manager sees them');
});

test('the Operator overview has stock and production but no sales or costs', async () => {
  const mine = (await operator('GET', '/overview?range=30days')).data;
  assert.ok(mine.tanks.length === 6 && mine.batches.length > 100 && mine.metrics.length === 30);
  assert.equal(mine.sales, undefined);
  for (const list of [mine.batches, mine.filteredBatches, mine.drafts, mine.qcFails]) {
    list.forEach((b) => assert.ok(!('total_raw_cost' in b) && !('cost_per_mt' in b)));
  }
  const full = (await manager('GET', '/overview')).data;
  assert.ok(full.sales.receivables > 0 && full.batches[0].total_raw_cost >= 0);
});

test('receipt → QC with a report → stock, with the names taken from the logins', async () => {
  const stock = async () => (await manager('GET', '/inventory')).data.materials.find((m) => m.material === 'Latex').available;
  const start = await stock();
  const saved = await operator('POST', '/receipts', receipt({ receivedBy: 'Someone else' }));
  assert.equal(saved.status, 200);
  assert.equal(await stock(), start, 'waiting for QC is not stock');

  const address = `/qc/${saved.data.qcRequestId}/decision`;
  assert.match((await qc('POST', address, decision({ remarks: '' }))).data.error, /Enter QC remarks/);
  assert.match((await qc('POST', address, decision({ file: null }))).data.error, /Attach the QC report/);
  assert.match((await qc('POST', address, decision({ file: new File(['<script>'], 'page.html') }))).data.error, /cannot be used/);
  assert.match((await qc('POST', address, decision({ file: new File([], 'empty.pdf') }))).data.error, /is empty/);
  assert.match((await qc('POST', address, decision({ file: new File([Buffer.alloc(15.5 * 1048576)], 'big.pdf') }))).data.error, /15.5 MB/);
  assert.equal((await qc('POST', address, decision({ file: new File([Buffer.alloc(17 * 1048576)], 'huge.pdf') }))).status, 413);
  assert.equal((await qc('POST', address, { decision: 'Approved' })).status, 400, 'not a form');
  assert.equal(fs.readdirSync(filesDir).length, 0, 'a refused decision leaves no file behind');

  const done = await qc('POST', address, decision({ role: 'Manager', decidedBy: 'Someone else' }));
  assert.deepEqual([done.status, done.data.status], [200, 'Approved']);
  assert.ok(Math.abs(await stock() - start - 100) < 1e-9);

  const request = (await qc('GET', '/qc')).data.purchase.find((r) => r.id === saved.data.qcRequestId);
  assert.deepEqual([request.requested_by, request.decided_by, request.file_name, request.remarks], ['R. Sharma', 'S. Kulkarni', 'रिपोर्ट 1.pdf', 'Within spec ₹ ✓']);
  const file = await qc('GET', `/qc/${request.id}/file`);
  assert.deepEqual([file.status, file.data, file.headers.get('content-type')], [200, '%PDF-1.4 lab report', 'application/pdf'], 'the type comes from the file name, not the sender');
  assert.match(file.headers.get('content-disposition'), /^inline/);
  assert.equal((await operator('GET', `/qc/${request.id}/file`)).status, 403);
  assert.equal((await qc('GET', '/qc/1/file')).status, 404, 'demo decisions have no file');

  assert.match((await manager('POST', address, decision({ decision: 'Rejected' }))).data.error, /already been approved/);
  assert.equal(fs.readdirSync(filesDir).length, 1);
});

test('a browser cannot set what only the server may set', async () => {
  const today = plantDate();
  const invoice = (await manager('POST', '/invoices', {
    customerId: 1, invoiceDate: today, dueDate: today, items: [{ productId: 1, qty: 1, rate: 38500 }], amountPaid: 45430, createdAt: '2020-01-01 10:00', issue: false
  })).data;
  const saved = (await manager('GET', `/invoices/${invoice.invoiceId}`)).data;
  assert.equal(saved.amount_paid, 0);
  assert.ok(saved.created_at.startsWith(today));
});

test('many people saving at the same moment never share a number', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? operator : manager)('POST', '/receipts', receipt({ isConfirm: false, grossKg: 12410 }))));
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(new Set(results.map((r) => r.data.grnNo)).size, 12);
});

test('rule messages reach the user; program faults do not leak details', async () => {
  const refused = await operator('POST', '/receipts', receipt({ rate: 0 }));
  assert.deepEqual([refused.status, refused.data.error], [400, 'Enter the rate; it must be more than ₹ 0.']);
  const error = console.error;
  console.error = () => {};
  const fault = await manager('POST', '/purchase-orders', { lines: 'not a list' });
  console.error = error;
  assert.equal(fault.status, 500);
  assert.match(fault.data.error, /nothing was saved/);
  const broken = await fetch(`${base}/customers`, { method: 'POST', headers: { Cookie: signedIn.Manager, 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(broken.status, 400);
});

test('reset rebuilds the demo, keeps the logins and removes the uploaded reports', async () => {
  await manager('POST', '/customers', { name: 'Temporary', state: 'Goa' });
  assert.equal((await manager('POST', '/demo/reset')).status, 200);
  const { customers } = (await manager('GET', '/sales')).data;
  assert.ok(!customers.some((c) => c.name === 'Temporary'));
  assert.equal(fs.readdirSync(filesDir).length, 0);
});

test('with the demo off, the demo logins do not exist', async () => {
  openEnv(newFile(), { demo: false });
  await prepareUsers({ demo: true });
  const { cookie } = await signIn('manager@petrochem.in');
  await saveUser({ name: 'Real manager', email: 'real@plant.in', role: 'Manager', password: 'a-real-password' });
  await prepareUsers({ demo: false }); // as the server does when it starts
  assert.equal((await signIn('manager@petrochem.in')).status, 401);
  assert.equal((await call(cookie, 'GET', '/me')).data.user, null);
  const real = (await signIn('real@plant.in', 'a-real-password')).cookie;
  assert.match((await call(real, 'POST', '/demo/reset')).data.error, /real plant data/);
});
