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
const gate = (...a) => as('Gatekeeper')(...a);
const accountant = (...a) => as('Accountant')(...a);
const owner = (...a) => as('Owner')(...a);
const EVERY_ROLE = ['Operator', 'QC', 'Gatekeeper', 'Accountant', 'Manager', 'Owner'];

const receipt = (over = {}) => ({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'CH-1', vehicleNo: 'MH-12', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, remarks: '', ...over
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
  for (const role of EVERY_ROLE) signedIn[role] = (await signIn(`${role.toLowerCase()}@petrochem.in`)).cookie;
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
  for (const role of ['toString', '', 'Boss']) await assert.rejects(saveUser({ name: 'X', email: 'x@x.in', role, password: 'long-enough' }), /role must be/);
});

test('every address needs a login, and each role reaches only its own pages', async () => {
  const pages = {
    '/overview': ['Operator', 'Accountant'], '/batches/form': ['Operator'], '/batches/1': ['Operator', 'QC', 'Accountant'],
    '/receipts/form': ['Operator', 'Gatekeeper', 'Accountant'], '/purchase-orders': ['Operator', 'Accountant'], '/boms': ['Operator', 'Accountant'],
    '/sales': ['Accountant'], '/invoices/1': ['Accountant'], '/qc': ['QC'], '/qc/counts': EVERY_ROLE,
    '/widgets': [], '/dashboards': [], '/inventory': [], '/daily-report': [], '/plant-setup': []
  }; // and every page for the Manager and the Owner
  for (const [address, allowed] of Object.entries(pages)) {
    assert.equal((await call(null, 'GET', address)).status, 401, address);
    for (const role of EVERY_ROLE) {
      const opens = ['Manager', 'Owner', ...allowed].includes(role);
      assert.equal((await as(role)('GET', address)).status, opens ? 200 : 403, `${role} ${address}`);
    }
  }
  const plant = ['Operator', 'QC', 'Gatekeeper'];
  const closed = {
    '/customers': plant, '/items': plant, '/payments': plant, '/invoices': plant, '/challans': plant, '/challans/1/addresses': plant, '/invoices/1/addresses': plant, '/returns': plant,
    '/credit-notes': plant, '/subscriptions': plant, '/receipts/1/costs': plant, '/receipts/1/reopen': [...plant, 'Accountant'], '/batches/1/reopen': [...plant, 'Accountant'], '/receipts': ['QC'],
    '/boms': ['QC', 'Gatekeeper'], '/boms/plan': ['QC', 'Gatekeeper'], '/purchase-orders': ['QC', 'Gatekeeper'], '/purchase-orders/1/cancel': ['QC', 'Gatekeeper'],
    '/batches': ['QC', 'Gatekeeper', 'Accountant'], '/qc/1/decision': ['Operator', 'Gatekeeper', 'Accountant'],
    '/dashboards': [...plant, 'Accountant'], '/dashboards/default': [...plant, 'Accountant'], '/demo/reset': [...plant, 'Accountant'],
    '/tanks': [...plant, 'Accountant'], '/products': [...plant, 'Accountant'], '/materials': [...plant, 'Accountant'], '/suppliers': [...plant, 'Accountant']
  };
  for (const [address, roles] of Object.entries(closed)) {
    for (const role of roles) assert.equal((await as(role)('POST', address, {})).status, 403, `${role} ${address}`);
  }
  for (const role of [...plant, 'Accountant']) assert.equal((await as(role)('DELETE', '/dashboards/999999')).status, 403, `${role} deletes a dashboard`);
  assert.notEqual((await owner('DELETE', '/dashboards/999999')).status, 403, 'the Owner deletes a dashboard');
  assert.equal((await manager('GET', '/nothing-here')).status, 404);
  assert.equal((await manager('GET', '/diesel')).status, 404);
  for (const removed of ['/quotes', '/quotes/1/status', '/quotes/1/order', '/sales-orders', '/sales-orders/1/status', '/diesel']) {
    assert.equal((await manager('POST', removed, {})).status, 404, removed);
  }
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
  assert.ok(mine.tanks.length === 8 && mine.batches.length > 100 && mine.metrics.length === 30);
  assert.equal(mine.sales, undefined);
  for (const list of [mine.batches, mine.filteredBatches, mine.drafts, mine.qcFails]) {
    list.forEach((b) => assert.ok(!('total_raw_cost' in b) && !('cost_per_mt' in b)));
  }
  const full = (await manager('GET', '/overview')).data;
  assert.ok(full.sales.receivables > 0 && full.batches[0].total_raw_cost >= 0);
});

test('the Accountant and the Owner see the overview and batches with money', async () => {
  for (const role of ['Accountant', 'Owner']) {
    const { data } = await as(role)('GET', '/overview?range=30days');
    assert.ok(data.sales.receivables > 0 && data.batches.some((b) => b.total_raw_cost > 0), role);
    assert.ok((await as(role)('GET', `/batches/${data.batches[0].id}`)).data.batch.cost_per_mt > 0, role);
  }
  const { data } = await operator('GET', '/batches/1');
  assert.ok(!('cost_per_mt' in data.batch) && data.materials.every((m) => !('rate' in m || 'cost' in m)), 'not the Operator');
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

test('the gate never gets a price, and the server works out the cost of its receipts', async () => {
  const [{ poId }] = (await accountant('POST', '/purchase-orders', { lines: [{ supplierId: 5, material: 'Latex', qty: 500, rate: 187.5 }] })).data;
  const poItemId = (await accountant('GET', '/purchase-orders')).data.orders.find((o) => o.id === poId).items[0].id;
  const costly = await accountant('POST', '/receipts', receipt({ isConfirm: false, rate: 199, freight: 300, tax: 50 }));
  const form = (await gate('GET', `/receipts/form?draftId=${costly.data.grnId}`)).data;
  assert.ok(form.openPoItems.some((i) => i.id === poItemId && i.qty === 500) && form.recentReceipts.length && form.draft.id === costly.data.grnId, 'the rest is there');
  const keys = [];
  JSON.stringify(form, (key, value) => { keys.push(key); return value; });
  assert.deepEqual(keys.filter((k) => /rate|cost|freight|tax|landed|amount|total|price/i.test(k)), []);

  // What the database holds after the gate saved: rate, freight, tax, landed rate.
  const lies = { rate: 1, freight: 999, tax: 999, atGate: false };
  const gateSaves = async (over) => {
    const reply = await gate('POST', '/receipts', receipt({ ...lies, ...over }));
    assert.equal(reply.status, 200, reply.data.error);
    const [g] = rows('SELECT * FROM goods_receipts WHERE id = ?', [reply.data.grnId]);
    const [lot] = rows('SELECT * FROM raw_material_lots WHERE lot_no = ?', [reply.data.lotNo]);
    if (over.isConfirm !== false) assert.equal(lot.landed_rate, g.landed_cost_per_unit);
    return { id: g.id, costs: [g.rate, g.freight, g.non_claimable_tax, g.landed_cost_per_unit] };
  };
  assert.deepEqual((await gateSaves({ poItemId })).costs, [187.5, 0, 0, 187.5], 'the rate of the PO line');
  assert.deepEqual((await gateSaves({ draftId: costly.data.grnId })).costs, [199, 300, 50, 202.5], 'costs entered on the draft stay');

  // Without a PO: the last rate of that supplier, else the last rate of the material.
  const passed = async (over) => {
    const r = await accountant('POST', '/receipts', receipt(over));
    assert.equal((await qc('POST', `/qc/${r.data.qcRequestId}/decision`, decision())).status, 200);
  };
  await passed({ supplierId: 4, rate: 171 });
  await passed({ supplierId: 5, rate: 183 });
  assert.equal((await gateSaves({ supplierId: 4 })).costs[0], 171);
  assert.equal((await gateSaves({ supplierId: 1 })).costs[0], 183);

  // The gate's own draft has no rate until it is confirmed.
  const own = await gateSaves({ isConfirm: false });
  assert.deepEqual(own.costs, [0, 0, 0, 0]);
  assert.deepEqual((await gateSaves({ draftId: own.id, poItemId })).costs, [187.5, 0, 0, 187.5]);

  // Costs entered on a draft do not carry over to another material, supplier or PO line.
  for (const [entered, change, rate] of [[{ material: 'Acid' }, {}, 183], [{}, { supplierId: 4 }, 171], [{}, { poItemId }, 187.5]]) {
    const draft = await accountant('POST', '/receipts', receipt({ isConfirm: false, rate: 199, freight: 300, ...entered }));
    assert.deepEqual((await gateSaves({ ...change, draftId: draft.data.grnId })).costs, [rate, 0, 0, rate]);
  }
});

test('the Operator keeps the prices on the Purchases pages, but cannot correct a confirmed cost', async () => {
  const form = (await operator('GET', '/receipts/form')).data;
  assert.ok(form.purchaseRates.Bitumen > 0 && form.openPoItems.length && form.openPoItems.every((i) => i.rate > 0 && i.amount > 0));
  assert.equal(form.costReceipts, undefined);
  assert.ok((await operator('GET', '/purchase-orders')).data.orders[0].total > 0 && (await operator('GET', '/boms')).data.boms[0].costPerMt > 0);
  const { grnId } = (await operator('POST', '/receipts', receipt({ rate: 205, freight: 100 }))).data;
  const landed = () => rows('SELECT landed_cost_per_unit AS x FROM goods_receipts WHERE id = ?', [grnId])[0].x;
  assert.equal(landed(), 206, 'the costs the Operator enters count');
  assert.equal((await operator('POST', `/receipts/${grnId}/costs`, { rate: 1 })).status, 403);
  for (const [who, rate] of [[accountant, 210], [manager, 211], [owner, 212]]) {
    assert.ok((await who('GET', '/receipts/form')).data.costReceipts.some((g) => g.id === grnId));
    assert.equal((await who('POST', `/receipts/${grnId}/costs`, { rate, freight: 0, tax: 0 })).status, 200);
    assert.equal(landed(), rate);
  }
});

test('an entry taken back from QC: only the Manager and the Owner finish it, whatever role the browser sends', async () => {
  const material = { line: 'Line 2', grade: 'PMB 40', outputTankId: 6, bitumenTankId: 1, bitumenQty: 1, containers: [{ capacityKg: 100, count: 9 }], items: [] };
  const batch = (await operator('POST', '/batches', { ...material, isSubmit: true })).data;
  const grn = (await gate('POST', '/receipts', receipt())).data;
  const [first, second] = await Promise.all([manager('POST', `/batches/${batch.batchId}/reopen`), owner('POST', `/batches/${batch.batchId}/reopen`)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 400], 'one of two edits wins');
  assert.equal((await owner('POST', `/receipts/${grn.grnId}/reopen`)).status, 200);

  const lie = { role: 'Manager', reopened_by: null };
  const refused = [
    await operator('POST', '/batches', { ...material, ...lie, draftId: batch.batchId, isSubmit: true }),
    await gate('POST', '/receipts', receipt({ ...lie, draftId: grn.grnId })),
    await accountant('POST', '/receipts', receipt({ ...lie, draftId: grn.grnId, isConfirm: false })),
    await operator('DELETE', `/receipts/drafts/${grn.grnId}`, lie)
  ];
  refused.forEach((r) => assert.ok(r.status === 400 && /is being corrected by/.test(r.data.error), r.data.error));

  // Everyone sees that it is being corrected; still nobody gets a price who may not.
  assert.ok((await operator('GET', '/batches/form?line=Line%202')).data.recentEntries.find((b) => b.id === batch.batchId).reopened_by);
  const form = (await gate('GET', `/receipts/form?draftId=${grn.grnId}`)).data;
  assert.ok(form.draft.reopened_by && !('rate' in form.draft));
  assert.doesNotMatch(JSON.stringify((await qc('GET', '/qc')).data.correcting), COSTS);
  assert.equal((await operator('GET', '/overview')).data.correcting.production[0].no, batch.batchNo);

  const again = await manager('POST', '/batches', { ...material, draftId: batch.batchId, isSubmit: true });
  assert.equal(again.data.batchNo, batch.batchNo);
  assert.equal(rows('SELECT operator_name AS x FROM production_batches WHERE id = ?', [batch.batchId])[0].x, 'R. Sharma');
  // An edit and a QC decision at the same moment: exactly one wins.
  const [edit, decided] = await Promise.all([manager('POST', `/batches/${batch.batchId}/reopen`), qc('POST', `/qc/${again.data.qcRequestId}/decision`, decision())]);
  assert.deepEqual([edit.status, decided.status].sort(), [200, 400]);
  assert.equal((await owner('DELETE', `/receipts/drafts/${grn.grnId}`)).status, 200);
  if (edit.status === 200) await manager('POST', '/batches', { ...material, draftId: batch.batchId, isSubmit: true });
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
  run('ALTER TABLE boms RENAME TO boms_gone'); // a fault only the program can cause
  const fault = await manager('GET', '/boms');
  run('ALTER TABLE boms_gone RENAME TO boms');
  console.error = error;
  assert.equal(fault.status, 500);
  assert.match(fault.data.error, /nothing was saved/);
  const broken = await fetch(`${base}/customers`, { method: 'POST', headers: { Cookie: signedIn.Manager, 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(broken.status, 400);
});

test('the Accountant changes addresses before a document is final, and nobody can after', async () => {
  const { today, invoices } = (await accountant('GET', '/sales')).data;
  const billTo = { name: 'Site office', address: '', city: 'Surat', state: 'Gujarat', gstin: '' };
  const draft = (await accountant('POST', '/invoices', { customerId: 1, invoiceDate: today, dueDate: today, items: [{ productId: 1, qty: 1, rate: 100 }] })).data;
  assert.equal((await accountant('POST', `/invoices/${draft.invoiceId}/addresses`, { billTo })).data.totals.igst, 18);
  const issued = invoices.find((i) => i.status === 'Unpaid');
  for (const as of [accountant, manager, owner]) {
    const refused = await as('POST', `/invoices/${issued.id}/addresses`, { billTo });
    assert.ok(refused.status >= 400 && /no longer be changed/.test(refused.data.error));
  }
});

test('reset rebuilds the demo, keeps the logins and removes the uploaded reports', async () => {
  await manager('POST', '/customers', { name: 'Temporary', state: 'Goa' });
  assert.equal((await manager('POST', '/demo/reset')).status, 200);
  const { customers } = (await manager('GET', '/sales')).data;
  assert.ok(!customers.some((c) => c.name === 'Temporary'));
  assert.equal(fs.readdirSync(filesDir).length, 0);
});

test('a demo database from before the new roles gets their logins, and keeps the others', async () => {
  run("DELETE FROM users WHERE role IN ('Gatekeeper', 'Accountant', 'Owner')");
  const before = rows('SELECT * FROM users ORDER BY id');
  await prepareUsers({ demo: true });
  assert.deepEqual(rows('SELECT * FROM users ORDER BY id').slice(0, before.length), before);
  for (const role of EVERY_ROLE) assert.equal((await signIn(`${role.toLowerCase()}@petrochem.in`)).data.user.role, role);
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
