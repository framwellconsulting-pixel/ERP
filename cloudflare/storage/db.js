// The database on Cloudflare: the SQLite storage of the Durable Object. Same functions as backend/storage/db.js.
let storage = null;

export function openDatabase(durableStorage) {
  storage = durableStorage;
}

// SQLite has no true/false and no "undefined": a field the form did not send is stored as empty.
const clean = (params) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

export const rows = (sql, params = []) => storage.sql.exec(sql, ...clean(params)).toArray();
export const row = (sql, params = []) => rows(sql, params)[0] || null;
export function run(sql, params = []) { rows(sql, params); }
export const exec = (sql) => run(sql);

let seeding = false;
export function setSeeding(on) { seeding = on; }

let inTransaction = false;

// Everything inside is saved together or not at all. The rules never wait in the middle of a save.
export function transaction(action) {
  if (inTransaction) return action(); // part of the save that is already running
  inTransaction = true;
  try {
    return storage.transactionSync(() => {
      const result = action();
      // Counts the saves of users, like the normal server.
      if (!seeding) run("UPDATE summary_stats SET value = value + 1 WHERE key = 'user_changes'");
      return result;
    });
  } finally {
    inTransaction = false;
  }
}
