import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

class SqlJsStatementShim {
  constructor(nativeDb, sql) {
    this.stmt = nativeDb.prepare(sql);
    this.params = [];
    this.rows = null;
    this.idx = -1;
  }
  bind(params = []) {
    this.params = params;
  }
  run(params = []) {
    this.stmt.run(...params);
    this.rows = null;
    this.idx = -1;
  }
  step() {
    if (this.rows === null) {
      this.rows = this.stmt.all(...this.params);
    }
    this.idx += 1;
    return this.idx < this.rows.length;
  }
  getAsObject() {
    return this.rows[this.idx];
  }
  free() {}
}

class SqlJsDatabaseShim {
  constructor(bytes) {
    this.native = new DatabaseSync(':memory:');
    if (bytes) {
      const snapshot = JSON.parse(Buffer.from(bytes).toString('utf8'));
      for (const stmt of snapshot.ddl) {
        this.native.exec(stmt);
      }
      for (const [table, rows] of Object.entries(snapshot.tables)) {
        if (!rows.length) continue;
        const cols = Object.keys(rows[0]);
        const placeholders = cols.map(() => '?').join(',');
        const ins = this.native.prepare(
          `INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders})`
        );
        for (const r of rows) {
          ins.run(...cols.map((c) => r[c]));
        }
      }
    }
  }
  close() {}
  exec(sql) {
    this.native.exec(sql);
  }
  run(sql, params = []) {
    if (params.length === 0) {
      this.native.exec(sql);
    } else {
      this.native.prepare(sql).run(...params);
    }
  }
  prepare(sql) {
    return new SqlJsStatementShim(this.native, sql);
  }
  export() {
    const tablesMeta = this.native
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all();
    const ddl = tablesMeta.map((t) => t.sql + ';');
    const tables = {};
    for (const t of tablesMeta) {
      tables[t.name] = this.native.prepare(`SELECT * FROM ${t.name}`).all();
    }
    return new Uint8Array(Buffer.from(JSON.stringify({ ddl, tables }), 'utf8'));
  }
}

export const DB_KEY = 'petrochem_erp_db_v2';

// The plant's date (India, UTC+5:30), worked out separately from the app so the tests can check it.
export const plantDate = (days = 0) => new Date(Date.now() + 330 * 60000 + days * 86400000).toISOString().slice(0, 10);

// Simulating the demo plant history takes most of a second, and it comes out the same for every test
// run on the same day. The first fresh database a test file builds is kept, and every later fresh one
// starts from a copy of it.
let seededSnapshot = null;

export function createTestEnv(store = new Map()) {
  const fresh = !store.has(DB_KEY);
  if (fresh && seededSnapshot) store.set(DB_KEY, seededSnapshot);
  const localStorageShim = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };

  const elements = new Map();
  const docListeners = {};

  function makeEl(id = '') {
    const listeners = {};
    const el = {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      files: [],
      dataset: {},
      children: [],
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        toggle(c, force) {
          if (force === undefined) {
            this._set.has(c) ? this._set.delete(c) : this._set.add(c);
          } else if (force) {
            this._set.add(c);
          } else {
            this._set.delete(c);
          }
        },
        contains(c) { return this._set.has(c); }
      },
      addEventListener(evt, fn) {
        listeners[evt] = listeners[evt] || [];
        listeners[evt].push(fn);
      },
      dispatch(evt, eventObj = {}) {
        (listeners[evt] || []).forEach((fn) => fn({ preventDefault() {}, target: el, ...eventObj }));
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      remove() {},
      querySelectorAll() { return []; },
      querySelector() { return makeEl('sub'); }
    };
    return el;
  }

  const documentShim = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    removeEventListener() {},
    createElement(tag) { return makeEl(tag); },
    addEventListener(evt, fn) {
      docListeners[evt] = docListeners[evt] || [];
      docListeners[evt].push(fn);
    }
  };

  const windowShim = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    localStorage: localStorageShim,
    initSqlJs: async () => ({ Database: SqlJsDatabaseShim })
  };

  const context = vm.createContext({
    window: windowShim,
    document: documentShim,
    localStorage: localStorageShim,
    initSqlJs: windowShim.initSqlJs,
    confirm: () => true,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    console,
    Date,
    Math,
    Number,
    String,
    Uint8Array,
    JSON,
    setTimeout
  });

  const files = [
    path.join(projectRoot, 'js', 'db.js'),
    path.join(projectRoot, 'js', 'app.js'),
    path.join(projectRoot, 'js', 'views', 'dashboard.js'),
    path.join(projectRoot, 'js', 'views', 'productionBatch.js'),
    path.join(projectRoot, 'js', 'views', 'inventory.js'),
    path.join(projectRoot, 'js', 'views', 'receiveMaterial.js'),
    path.join(projectRoot, 'js', 'views', 'customDashboard.js'),
    path.join(projectRoot, 'js', 'views', 'bom.js'),
    path.join(projectRoot, 'js', 'views', 'purchases.js'),
    path.join(projectRoot, 'js', 'views', 'sales.js'),
    path.join(projectRoot, 'js', 'views', 'qc.js')
  ];
  for (const f of files) {
    vm.runInContext(fs.readFileSync(f, 'utf8'), context);
  }

  if (fresh && !seededSnapshot) {
    const init = windowShim.DB.init;
    windowShim.DB.init = async function cachingInit() {
      await init.call(this);
      if (!seededSnapshot) seededSnapshot = store.get(DB_KEY);
    };
  }

  return {
    window: windowShim,
    DB: windowShim.DB,
    App: windowShim.App,
    document: documentShim,
    localStorage: localStorageShim,
    SqlJsDatabaseShim,
    docListeners,
    makeEl,
    storage: store
  };
}
