// A real SQLite file per test, with the demo plant in it. The demo comes out the same for every test run on
// the same day, so it is built once per test file and copied after that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase, useDatabase, rows, run, exec } from '../../storage/db.js';
import * as prepare from '../../storage/prepare.js';

// Every function of every model under one name, the way the tests call them: DB.saveChallan(…).
const models = path.join(import.meta.dirname, '../../models');
const rules = Object.assign({}, prepare, ...await Promise.all(fs.readdirSync(models).map((f) => import(`../../models/${f}`))));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-test-'));
const handles = [];
process.on('exit', () => {
  handles.forEach((h) => { try { h.close(); } catch (_) { /* already closed */ } });
  fs.rmSync(dir, { recursive: true, force: true });
});

let files = 0;
let seeded = null;

// The plant's date (India, UTC+5:30), worked out separately from the app so the tests can check it.
export const plantDate = (days = 0) => new Date(Date.now() + 330 * 60000 + days * 86400000).toISOString().slice(0, 10);
export const newFile = () => path.join(dir, `plant-${files += 1}.db`);

export function openEnv(file, { demo = true } = {}) {
  const handle = openDatabase(file);
  handles.push(handle);
  rules.prepareDatabase({ demo });
  // Several databases are open at once in a test file: point the rules at this one before every call.
  const DB = Object.fromEntries(Object.entries(rules).map(([name, value]) => [
    name, typeof value === 'function' ? (...args) => { useDatabase(handle); if (name !== 'prepareDatabase') rules.loadMaterials(); return value(...args); } : value
  ]));
  return { DB, file, handle, use: () => useDatabase(handle) };
}

// No file: a fresh demo plant. With a file: open it again, as after a server restart.
export async function initializedEnv(file) {
  if (file) return openEnv(file);
  if (!seeded) {
    const first = openEnv(newFile());
    seeded = newFile();
    first.use();
    exec(`VACUUM INTO '${seeded.replace(/\\/g, '/')}'`);
  }
  const copy = newFile();
  fs.copyFileSync(seeded, copy);
  return openEnv(copy);
}

const tables = () => rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);

// Reads every table, so a test can change saved data behind the app's back and write it again.
export function snapshotOf(env) {
  env.use();
  return { tables: Object.fromEntries(tables().map((t) => [t, rows(`SELECT * FROM ${t}`)])) };
}

export function saveSnapshot(env, snap) {
  env.use();
  exec('BEGIN'); // one save, not thousands
  tables().forEach((t) => {
    if (!snap.tables[t]) { exec(`DROP TABLE ${t}`); return; }
    run(`DELETE FROM ${t}`);
    snap.tables[t].forEach((r) => {
      const cols = Object.keys(r);
      run(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, cols.map((c) => r[c]));
    });
  });
  exec('COMMIT');
}
