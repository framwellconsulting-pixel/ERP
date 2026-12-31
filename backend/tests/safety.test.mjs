// Broken connections and backups: the same entry sent twice is saved once, and a backup can really be put back.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { prepareUsers } from '../models/users.js';
import routes from '../routes/index.js';
import { makeBackup, listBackups, restoreBackup } from '../storage/backups.js';
import { closeDatabase, openDatabase, rows, run, useDatabase } from '../storage/db.js';
import { openFiles } from '../storage/files.js';
import { initializedEnv, plantDate } from './helpers/env.mjs';

const today = plantDate();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-safety-'));
let env;
let base;
let server;
const cookies = {};
const count = (table) => rows(`SELECT COUNT(*) AS n FROM ${table}`)[0].n;

async function send(user, address, body, id, { method = 'POST' } = {}) {
  const isForm = body instanceof FormData;
  const res = await fetch(base + address, {
    method, body: isForm ? body : JSON.stringify(body),
    headers: { ...(!isForm && { 'Content-Type': 'application/json' }), Cookie: cookies[user] || '', ...(id && { 'X-Save-Id': id }) }
  });
  return { status: res.status, cookie: res.headers.get('set-cookie'), data: await res.json() };
}
let ids = 0;
const newId = () => `test-save-id-${String(ids += 1).padStart(6, '0')}`;

before(async () => {
  env = await initializedEnv();
  openFiles(path.join(dir, 'files'));
  await prepareUsers({ demo: true });
  server = createApp({ demo: true }).listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
  for (const role of ['manager', 'accountant']) cookies[role] = (await send(role, '/login', { email: `${role}@petrochem.in`, password: 'petro123' })).cookie.split(';')[0];
});
after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

const block = { name: 'A Ltd', address: '', city: 'Pune', state: 'Uttar Pradesh', gstin: '' };
const challan = { customerId: 1, dcDate: today, dispatch: true, vehicleNo: 'V', driver: '', notes: '', billTo: block, shipTo: block, items: [{ productId: 1, qty: 0.5, rate: 38500 }] };
const tank = () => rows("SELECT SUM(current_mt) AS mt FROM tanks WHERE category = (SELECT tank_category FROM products WHERE id = 1)")[0].mt;

test('every address that saves something is protected against saving twice', () => {
  const free = ['/login', '/logout', '/demo/reset', '/boms/plan'];
  const all = [];
  const walk = (router) => router.stack.forEach((layer) => {
    if (layer.route) { if (!layer.route.methods.get && !free.includes(layer.route.path)) all.push([layer.route.path, layer.route.stack.at(-1).handle.name]); }
    else if (layer.handle.stack) walk(layer.handle);
  });
  walk(routes);
  assert.ok(all.length >= 30, `${all.length} addresses`);
  assert.deepEqual(all.filter(([, name]) => name !== 'savesOnce'), []);
});

test('the same entry sent again gets the first answer: one document, stock moved once', async () => {
  const id = newId();
  const start = { docs: count('delivery_challans'), mt: tank() };
  const answers = await Promise.all([1, 2, 3].map(() => send('manager', '/challans', challan, id)));
  assert.deepEqual(answers.map((a) => a.status), [200, 200, 200]);
  assert.equal(new Set(answers.map((a) => a.data.dcNo)).size, 1);
  assert.equal(count('delivery_challans'), start.docs + 1);
  assert.ok(Math.abs(tank() - (start.mt - 0.5)) < 1e-9, 'stock left once');
  await send('manager', '/challans', challan, newId());
  assert.equal(count('delivery_challans'), start.docs + 2, 'a new entry is a new document');
});

test('an entry that was changed after it was saved is refused with the saved number; another user never gets the answer', async () => {
  const id = newId();
  const { data } = await send('manager', '/challans', challan, id);
  const docs = count('delivery_challans');
  const changed = await send('manager', '/challans', { ...challan, vehicleNo: 'OTHER' }, id);
  assert.equal(changed.status, 400);
  assert.ok(changed.data.error.includes(data.dcNo), changed.data.error);
  assert.equal((await send('accountant', '/challans', challan, id)).status, 400);
  assert.equal(count('delivery_challans'), docs);
  assert.equal((await send('manager', '/challans', challan, 'x')).status, 400, 'an id that is not one');
});

test('a refused entry is not remembered: corrected, it is saved under the same id', async () => {
  const id = newId();
  const docs = count('delivery_challans');
  assert.equal((await send('manager', '/challans', { ...challan, items: [] }, id)).status, 400);
  assert.equal((await send('manager', '/challans', challan, id)).status, 200);
  assert.equal(count('delivery_challans'), docs + 1);
});

test('a fault after the save undoes the save too', async () => {
  const docs = count('delivery_challans');
  const error = console.error;
  console.error = () => {};
  run("CREATE TRIGGER full BEFORE INSERT ON saved_requests BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  const res = await send('manager', '/challans', challan, newId());
  run('DROP TRIGGER full');
  console.error = error;
  assert.equal(res.status, 500);
  assert.equal(count('delivery_challans'), docs);
});

test('a QC decision with a report is made once, and the report is stored once', async () => {
  const grn = await send('manager', '/receipts', {
    isConfirm: true, material: 'Latex', supplierId: 5, challanNo: 'C', vehicleNo: 'V', challanQty: 0.1, grossKg: 12500, tareKg: 12400, rate: 200, freight: 0, tax: 0, remarks: ''
  });
  const [{ id: qcId }] = rows('SELECT id FROM qc_requests WHERE qc_no = ?', [grn.data.qcNo]);
  const form = () => { const f = new FormData(); f.append('decision', 'Approved'); f.append('remarks', 'ok'); f.append('file', new File(['report'], 'r.txt')); return f; };
  const id = newId();
  const first = await send('manager', `/qc/${qcId}/decision`, form(), id);
  assert.equal(first.status, 200, first.data.error);
  assert.deepEqual((await send('manager', `/qc/${qcId}/decision`, form(), id)).data, first.data);
  assert.equal(fs.readdirSync(path.join(dir, 'files')).length, 1);
});

test('a backup is complete, can be put back, and is refused while the ERP is running', async () => {
  const places = { databaseFile: env.file, filesDir: path.join(dir, 'files'), backupDir: path.join(dir, 'backups') };
  const docs = count('delivery_challans');
  const name = path.basename(await makeBackup(places));
  assert.deepEqual(listBackups(places.backupDir), [name]);
  assert.equal(fs.readdirSync(path.join(places.backupDir, 'files')).length, 1);
  await send('manager', '/challans', challan, newId());
  assert.throws(() => restoreBackup(places, name), /still running/);
  assert.equal(count('delivery_challans'), docs + 1, 'nothing was touched');

  // The same on a plant of its own, that nobody has open.
  const own = { databaseFile: path.join(dir, 'plant/erp.db'), filesDir: path.join(dir, 'plant/files'), backupDir: places.backupDir };
  restoreBackupOf(own, name, docs);
  fs.writeFileSync(own.databaseFile, 'this is not a database any more');
  const aside = restoreBackupOf(own, name, docs);
  assert.ok(fs.existsSync(path.join(aside, 'erp.db')), 'the damaged one is kept');
  assert.equal(fs.readdirSync(own.filesDir).length, 1, 'the QC report is back');

  const bad = 'erp-2020-01-01.db';
  fs.writeFileSync(path.join(places.backupDir, bad), 'damaged');
  assert.throws(() => restoreBackup(own, bad));
  assert.throws(() => restoreBackup(own, '../erp.db'), /no backup called/);
  openDatabase(own.databaseFile);
  assert.equal(count('delivery_challans'), docs, 'a damaged backup replaces nothing');
  closeDatabase();
  useDatabase(env.handle);

  for (let day = 10; day < 45; day += 1) fs.writeFileSync(path.join(places.backupDir, `erp-2021-01-${day}.db`), '');
  fs.writeFileSync(path.join(places.backupDir, 'erp-2020-01-01_101500.db'), '');
  await makeBackup(places);
  const kept = listBackups(places.backupDir);
  assert.equal(kept.length, 31, '30 days, and the one made by hand');
  assert.ok(kept.includes(name) && kept.includes('erp-2020-01-01_101500.db'));
});

function restoreBackupOf(places, name, docs) {
  const aside = restoreBackup(places, name);
  openDatabase(places.databaseFile);
  assert.equal(count('delivery_challans'), docs);
  closeDatabase();
  useDatabase(env.handle);
  return aside;
}
