// The only file that talks to the database: SQLite, saved as one file on the server.
// Every rule is written against rows / row / run / transaction, so changing the database means changing this file.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

let database = null;

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = new DatabaseSync(file);
  // WAL keeps reads fast while someone saves; FULL means a confirmed save survives a power cut.
  next.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  database = next;
  return next;
}

// Tests keep several databases open at once and choose which one the rules work on.
export function useDatabase(handle) {
  database = handle;
}

export function closeDatabase() {
  if (database) database.close();
  database = null;
}

// A safe copy while the server is running. Copying the file by hand could miss the newest saves.
export const backupTo = (file) => backup(database, file);

// SQLite has no true/false and no "undefined": a field the form did not send is stored as empty.
const clean = (params) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

export const rows = (sql, params = []) => database.prepare(sql).all(...clean(params));

export const row = (sql, params = []) => rows(sql, params)[0] || null;

export function run(sql, params = []) {
  database.prepare(sql).run(...clean(params));
}

export const exec = (sql) => database.exec(sql);

// True while the demo history is written: those saves do not count as user changes.
let seeding = false;
export function setSeeding(on) {
  seeding = on;
  // The demo is hundreds of small saves that can simply be written again, so skip the wait for the disk.
  exec(`PRAGMA synchronous = ${on ? 'OFF' : 'FULL'}`);
}

let inTransaction = false;

// Everything inside is saved together or not at all. The rules never wait in the middle of a save, and Node
// runs one save at a time, so two people can never use the same stock or get the same document number.
export function transaction(action) {
  if (inTransaction) return action(); // part of the save that is already running
  exec('BEGIN IMMEDIATE');
  inTransaction = true;
  try {
    const result = action();
    // Any change made by a person keeps this database; an untouched demo is rebuilt for a new day.
    if (!seeding) run("UPDATE summary_stats SET value = value + 1 WHERE key = 'user_changes'");
    exec('COMMIT');
    return result;
  } catch (err) {
    exec('ROLLBACK');
    throw err;
  } finally {
    inTransaction = false;
  }
}
