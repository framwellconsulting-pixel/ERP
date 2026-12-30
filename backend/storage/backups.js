// Copies of the database and the uploaded files.
//   erp-2026-12-30.db   one per day, refreshed every few hours while the server runs; the last 30 days are kept
//   erp-….db            made by hand with "npm run backup"; never deleted by the program
//   files/              every uploaded file
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { dateOffset, now } from '../models/common.js';
import { logError } from './log.js';

const KEEP_DAYS = 30;
const REFRESH_MS = 4 * 3600000;
const LATE_MS = 26 * 3600000;
const DAILY = /^erp-\d{4}-\d{2}-\d{2}\.db$/;

const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const timeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).mtimeMs : 0);

function copyMissing(from, to) {
  fs.mkdirSync(to, { recursive: true });
  const there = new Set(list(to));
  list(from).filter((name) => !there.has(name)).forEach((name) => {
    fs.copyFileSync(path.join(from, name), path.join(to, `${name}.part`));
    fs.renameSync(path.join(to, `${name}.part`), path.join(to, name)); // never half a file under its real name
  });
}

// Throws when the file is damaged. Also makes it one complete file, without the -wal file next to it.
function checkCopy(file) {
  const copy = new DatabaseSync(file);
  try {
    copy.exec('PRAGMA journal_mode = DELETE');
    const result = copy.prepare('PRAGMA integrity_check').get().integrity_check;
    if (result !== 'ok') throw new Error(`The copy of the database is damaged: ${result}`);
  } finally {
    copy.close();
  }
}

/** Makes one copy and returns its path. It is checked before it replaces an older one. */
export async function makeBackup({ databaseFile, filesDir, backupDir }, name = `erp-${dateOffset(0)}.db`) {
  fs.mkdirSync(backupDir, { recursive: true });
  const target = path.join(backupDir, name);
  const part = `${target}.part`;
  fs.rmSync(part, { force: true });
  const source = new DatabaseSync(databaseFile, { readOnly: true }); // a connection of its own sees only finished saves
  try {
    await backup(source, part, { rate: 1000000 }); // all pages in one step, so a save cannot come in between
  } finally {
    source.close();
  }
  checkCopy(part);
  copyMissing(filesDir, path.join(backupDir, 'files')); // after the database, so every file it names is there
  fs.renameSync(part, target);
  list(backupDir).filter((n) => DAILY.test(n)).sort().slice(0, -KEEP_DAYS).forEach((n) => fs.rmSync(path.join(backupDir, n)));
  return target;
}

export const manualName = () => `erp-${now().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '')}.db`;
export const listBackups = (dir) => list(dir).filter((n) => /^erp-.*\.db$/.test(n)).sort();

// ---------- While the server runs ----------

let running = null; // { places, failed }

export async function backupIfDue(places) {
  if (Date.now() - timeOf(path.join(places.backupDir, `erp-${dateOffset(0)}.db`)) < REFRESH_MS) return;
  try {
    await makeBackup(places);
    if (running) running.failed = false;
  } catch (err) {
    if (running) running.failed = true;
    logError('The backup failed', err);
  }
}

export async function startBackups(places) {
  running = { places, failed: false };
  await backupIfDue(places);
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    await backupIfDue(places);
    busy = false;
  }, 15 * 60000).unref();
}

/** For the Manager's menu. null: this server makes no backups (the demo). */
export function backupStatus() {
  if (!running) return { at: null, late: false, on: false };
  const { backupDir } = running.places;
  const at = Math.max(0, ...listBackups(backupDir).map((n) => timeOf(path.join(backupDir, n))));
  return { on: true, at: at || null, late: running.failed || Date.now() - at > LATE_MS };
}

// ---------- Putting one back ----------

/** Replaces the database by a backup. What was there is moved to a folder next to it, never deleted. */
export function restoreBackup({ databaseFile, filesDir, backupDir }, name) {
  if (!listBackups(backupDir).includes(name)) throw new Error(`There is no backup called ${name}.`);
  const part = `${databaseFile}.part`;
  fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
  fs.copyFileSync(path.join(backupDir, name), part);
  try {
    checkCopy(part);
    if (fs.existsSync(databaseFile)) refuseWhileRunning(databaseFile);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  const aside = fs.mkdtempSync(path.join(path.dirname(databaseFile), `before-restore-${manualName().slice(4, -3)}-`));
  ['', '-wal', '-shm'].map((end) => databaseFile + end).filter((f) => fs.existsSync(f)).forEach((f) => fs.renameSync(f, path.join(aside, path.basename(f))));
  fs.renameSync(part, databaseFile);
  copyMissing(path.join(backupDir, 'files'), filesDir);
  return aside;
}

// Leaving WAL needs the file for itself, so it fails while the server has it open. A damaged database may be replaced.
function refuseWhileRunning(file) {
  let current;
  try {
    current = new DatabaseSync(file);
    current.exec('PRAGMA journal_mode = DELETE');
  } catch (err) {
    if (/locked|busy/i.test(err.message)) throw new Error('The ERP is still running. Stop it first, then restore.');
  } finally {
    current?.close();
  }
}
