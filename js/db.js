/**
 * Browser-local SQLite database powered by sql.js and persisted to localStorage.
 */
(function () {
  const DB_KEY = 'petrochem_erp_db_v2';
  const LEGACY_DB_KEYS = ['petrochem_erp_db_v1'];
  const SQL_JS_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';
  let SQL;
  let database;
  let savedCopy = null; // the copy last written to, or read from, browser storage

  function toBytes(base64) {
    const binary = atob(base64);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }

  function toBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function openCopy(base64) {
    const next = new SQL.Database(toBytes(base64));
    if (database) database.close();
    database = next;
    savedCopy = base64;
  }

  // If the browser cannot store the change, go back to the last saved copy: what is on screen must never
  // differ from what is saved, or the user repeats the entry and gets it twice.
  function persist() {
    const copy = toBase64(database.export());
    try {
      window.localStorage.setItem(DB_KEY, copy);
    } catch (err) {
      console.error('Browser storage refused the save:', err);
      if (savedCopy) openCopy(savedCopy);
      throw new Error('This browser has no storage space left, so nothing was saved. Free up space, then enter it again.');
    }
    savedCopy = copy;
  }

  // Two tabs (say stores and QC) share one saved database. Without this, a tab still holding the old copy
  // would overwrite the other tab's approvals the next time it saves.
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event.key !== DB_KEY || !SQL || !database) return;
      if (!event.newValue || event.newValue === savedCopy) return;
      try {
        openCopy(event.newValue);
        window.dispatchEvent(new Event('erp-db-changed'));
      } catch (err) {
        console.error('Could not reload the database saved by another tab:', err);
      }
    });
  }

  function rows(sql, params = []) {
    const statement = database.prepare(sql);
    try {
      statement.bind(params);
      const result = [];
      while (statement.step()) {
        result.push(statement.getAsObject());
      }
      return result;
    } finally {
      statement.free();
    }
  }

  function row(sql, params = []) {
    return rows(sql, params)[0] || null;
  }

  function run(sql, params = []) {
    database.run(sql, params);
  }

  // True while the demo history is written: saves are batched and do not count as user changes.
  let seeding = false;

  let inTransaction = false;

  function transaction(action) {
    if (inTransaction) return action(); // part of the save that is already running
    if (!seeding) {
      // Another tab may have saved a moment ago: always build on the newest copy.
      const stored = window.localStorage.getItem(DB_KEY);
      if (stored && stored !== savedCopy) openCopy(stored);
    }
    let result;
    database.run('BEGIN TRANSACTION');
    inTransaction = true;
    try {
      result = action();
      // Any change made by a person keeps this database; an untouched demo is rebuilt for a new day.
      if (!seeding) database.run("UPDATE summary_stats SET value = value + 1 WHERE key = 'user_changes'");
      database.run('COMMIT');
    } catch (err) {
      database.run('ROLLBACK');
      throw err;
    } finally {
      inTransaction = false;
    }
    if (!seeding) persist();
    return result;
  }

  function createSchema() {
    database.exec(`
      CREATE TABLE IF NOT EXISTS tanks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        capacity_mt REAL NOT NULL,
        current_mt REAL NOT NULL,
        reorder_pct REAL NOT NULL DEFAULT 25,
        unit TEXT NOT NULL DEFAULT 'MT'
      );
      CREATE TABLE IF NOT EXISTS suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        code TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS raw_material_lots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lot_no TEXT NOT NULL UNIQUE,
        material TEXT NOT NULL,
        supplier_id INTEGER,
        tank_id INTEGER,
        received_qty REAL NOT NULL,
        remaining_qty REAL NOT NULL,
        unit TEXT NOT NULL,
        landed_rate REAL NOT NULL,
        received_at TEXT NOT NULL,
        qc_status TEXT NOT NULL DEFAULT 'Accepted'
      );
      CREATE TABLE IF NOT EXISTS goods_receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        grn_no TEXT NOT NULL UNIQUE,
        lot_no TEXT NOT NULL,
        material TEXT NOT NULL,
        supplier_id INTEGER,
        challan_no TEXT,
        vehicle_no TEXT,
        challan_qty_mt REAL DEFAULT 0,
        gross_kg REAL DEFAULT 0,
        tare_kg REAL DEFAULT 0,
        net_mt REAL DEFAULT 0,
        rate REAL DEFAULT 0,
        freight REAL DEFAULT 0,
        non_claimable_tax REAL DEFAULT 0,
        landed_cost_per_unit REAL DEFAULT 0,
        grade_viscosity TEXT,
        temp_c REAL DEFAULT 0,
        test_cert_name TEXT,
        qc_result TEXT DEFAULT 'Accepted',
        tank_id INTEGER,
        remarks TEXT,
        status TEXT NOT NULL DEFAULT 'Confirmed',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS production_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_no TEXT NOT NULL UNIQUE,
        line TEXT NOT NULL,
        grade TEXT NOT NULL,
        output_tank_id INTEGER,
        bitumen_tank_id INTEGER,
        bitumen_qty_mt REAL DEFAULT 0,
        bitumen_temp_c REAL DEFAULT 0,
        soap_ph REAL DEFAULT 0,
        blending_temp_c REAL DEFAULT 0,
        mixing_time_min REAL DEFAULT 0,
        finished_qty_mt REAL DEFAULT 0,
        start_time TEXT,
        end_time TEXT,
        qc_status TEXT DEFAULT 'Pending',
        total_raw_cost REAL DEFAULT 0,
        cost_per_mt REAL DEFAULT 0,
        yield_pct REAL DEFAULT 0,
        operator_name TEXT,
        remarks TEXT,
        status TEXT NOT NULL DEFAULT 'Done',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS batch_materials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id INTEGER NOT NULL,
        material TEXT NOT NULL,
        lot_no TEXT,
        qty REAL NOT NULL,
        unit TEXT NOT NULL,
        rate REAL NOT NULL,
        cost REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS daily_metrics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        metric_date TEXT NOT NULL,
        production_mt REAL NOT NULL,
        bitumen_consumed_mt REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS summary_stats (
        key TEXT PRIMARY KEY,
        value REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        line TEXT NOT NULL,
        grade TEXT NOT NULL,
        tank_category TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT 'MT',
        rate REAL NOT NULL DEFAULT 0,
        hsn TEXT
      );
      CREATE TABLE IF NOT EXISTS boms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bom_no TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        product_id INTEGER NOT NULL,
        output_qty REAL NOT NULL,
        output_unit TEXT NOT NULL DEFAULT 'MT',
        description TEXT,
        status TEXT NOT NULL DEFAULT 'Active',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bom_components (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bom_id INTEGER NOT NULL,
        material TEXT NOT NULL,
        qty REAL NOT NULL,
        unit TEXT NOT NULL,
        scrap_pct REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS purchase_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        po_no TEXT NOT NULL UNIQUE,
        supplier_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'Open',
        source TEXT NOT NULL DEFAULT 'Manual',
        expected_date TEXT,
        notes TEXT,
        total REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS po_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        po_id INTEGER NOT NULL,
        material TEXT NOT NULL,
        qty REAL NOT NULL,
        unit TEXT NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL,
        received_qty REAL NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        gstin TEXT,
        state TEXT NOT NULL,
        city TEXT,
        terms_days INTEGER NOT NULL DEFAULT 30,
        phone TEXT
      );
      CREATE TABLE IF NOT EXISTS sales_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        so_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        order_date TEXT NOT NULL,
        expected_date TEXT,
        status TEXT NOT NULL DEFAULT 'Draft',
        notes TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        tax_total REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS so_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        so_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invoices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        so_id INTEGER,
        invoice_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Draft',
        subtotal REAL NOT NULL DEFAULT 0,
        cgst REAL NOT NULL DEFAULT 0,
        sgst REAL NOT NULL DEFAULT 0,
        igst REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        amount_paid REAL NOT NULL DEFAULT 0,
        vehicle_no TEXT,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invoice_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        description TEXT,
        hsn TEXT,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER NOT NULL,
        payment_date TEXT NOT NULL,
        amount REAL NOT NULL,
        mode TEXT,
        reference TEXT
      );
      CREATE TABLE IF NOT EXISTS quotes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        quote_date TEXT NOT NULL,
        expiry_date TEXT,
        status TEXT NOT NULL DEFAULT 'Draft',
        notes TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        tax_total REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        converted_to TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS quote_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quote_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS delivery_challans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dc_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        so_id INTEGER,
        dc_date TEXT NOT NULL,
        vehicle_no TEXT,
        driver TEXT,
        status TEXT NOT NULL DEFAULT 'Draft',
        notes TEXT,
        total REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dc_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dc_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sales_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sr_no TEXT NOT NULL UNIQUE,
        invoice_id INTEGER NOT NULL,
        customer_id INTEGER NOT NULL,
        return_date TEXT NOT NULL,
        reason TEXT,
        restocked INTEGER NOT NULL DEFAULT 0,
        credit_note_id INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sr_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sr_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        amount REAL NOT NULL
      );
      CREATE TABLE IF NOT EXISTS credit_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cn_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        invoice_id INTEGER,
        sr_id INTEGER,
        cn_date TEXT NOT NULL,
        reason TEXT,
        subtotal REAL NOT NULL DEFAULT 0,
        cgst REAL NOT NULL DEFAULT 0,
        sgst REAL NOT NULL DEFAULT 0,
        igst REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        applied_amount REAL NOT NULL DEFAULT 0,
        refunded_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Open',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        qty REAL NOT NULL,
        rate REAL NOT NULL,
        frequency TEXT NOT NULL DEFAULT 'Monthly',
        start_date TEXT NOT NULL,
        next_date TEXT NOT NULL,
        end_date TEXT,
        status TEXT NOT NULL DEFAULT 'Active',
        invoice_count INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dashboards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        widgets TEXT NOT NULL DEFAULT '[]',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_by TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS qc_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        qc_no TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        ref_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pending',
        requested_by TEXT,
        requested_at TEXT NOT NULL,
        remarks TEXT,
        file_name TEXT,
        file_type TEXT,
        file_size INTEGER NOT NULL DEFAULT 0,
        file_key TEXT,
        decided_by TEXT,
        decided_at TEXT,
        stock_posted INTEGER NOT NULL DEFAULT 0
      );
    `);

    // Older browser databases predate purchase orders: add the link column in place.
    const grnColumns = rows('PRAGMA table_info(goods_receipts)').map((col) => col.name);
    if (!grnColumns.includes('po_item_id')) {
      database.exec('ALTER TABLE goods_receipts ADD COLUMN po_item_id INTEGER');
    }
    const invColumns = rows('PRAGMA table_info(invoices)').map((col) => col.name);
    if (!invColumns.includes('dc_id')) database.exec('ALTER TABLE invoices ADD COLUMN dc_id INTEGER');
    if (!invColumns.includes('quote_id')) database.exec('ALTER TABLE invoices ADD COLUMN quote_id INTEGER');
    if (!invColumns.includes('subscription_id')) database.exec('ALTER TABLE invoices ADD COLUMN subscription_id INTEGER');
    // stock_posted = 1: a batch from the old flow whose output was already put into the tank before QC.
    const qcColumns = rows('PRAGMA table_info(qc_requests)').map((col) => col.name);
    if (!qcColumns.includes('stock_posted')) database.exec('ALTER TABLE qc_requests ADD COLUMN stock_posted INTEGER NOT NULL DEFAULT 0');
  }

  // ---------- Shared helpers for the Purchases / BOM / Sales / Dashboard modules ----------

  const COMPANY_STATE = 'Maharashtra';
  const GST_RATE = 0.18;
  // Tag on goods receipts, raw material lots and production batches that are waiting for QC.
  const QC_TAG = 'Under QC';

  const MATERIALS = [
    { name: 'Bitumen', code: 'BIT', unit: 'MT', purchasable: true, supplierId: 1, defaultRate: 48500 },
    { name: 'Water', code: 'WAT', unit: 'L', purchasable: false, supplierId: null, defaultRate: 0.25 },
    { name: 'Emulsifier', code: 'EMU', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 185 },
    { name: 'Acid', code: 'ACD', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 42 },
    { name: 'Latex', code: 'LTX', unit: 'kg', purchasable: true, supplierId: 5, defaultRate: 210 },
    { name: 'Polymer', code: 'POL', unit: 'kg', purchasable: true, supplierId: 3, defaultRate: 245 },
    { name: 'Extender oil', code: 'OIL', unit: 'kg', purchasable: true, supplierId: 2, defaultRate: 95 },
    { name: 'Stabiliser', code: 'STB', unit: 'kg', purchasable: true, supplierId: 4, defaultRate: 310 }
  ];

  function materialInfo(name) {
    return MATERIALS.find((m) => m.name.toLowerCase() === String(name).toLowerCase())
      || { name, code: 'MAT', unit: 'kg', purchasable: true, supplierId: null, defaultRate: 0 };
  }

  // toPrecision removes the binary dust (5198.985 is stored as 5198.98499…), so half a paisa rounds up.
  const roundTo = (n, factor) => Math.round(Number(((Number(n) || 0) * factor).toPrecision(14))) / factor;
  const round2 = (n) => roundTo(n, 100); // rupees
  const round3 = (n) => roundTo(n, 1000); // MT, to the kilogram
  const qtyText = (n) => String(round3(n));

  // The plant runs on Indian time (UTC+5:30) whatever the computer is set to. now() is that wall clock,
  // held in the UTC fields of a Date: read it only with the UTC getters or toISOString().
  // While the demo history is being written, clockMs moves through it so every record gets the time it
  // "happened". Outside seeding it is the real clock.
  const IST_OFFSET_MS = 330 * 60000;
  let clockMs = null;
  const now = () => new Date(clockMs === null ? Date.now() + IST_OFFSET_MS : clockMs);

  function dateOffset(days) {
    const date = now();
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function nowStamp() {
    return now().toISOString().slice(0, 16).replace('T', ' ');
  }

  // Numbers run on from the last one used with the same prefix. They are given out only while saving, so
  // two open forms can never hold the same number. `base` is where the demo history starts counting.
  function nextDocNo(table, col, prefix, base, pad = 6) {
    const last = row(`SELECT MAX(${col}) AS no FROM ${table} WHERE ${col} GLOB ?`, [`${prefix}[0-9]*`]).no;
    const isEmpty = !row(`SELECT 1 AS x FROM ${table} LIMIT 1`);
    const n = last ? Number(last.slice(prefix.length)) + 1 : (isEmpty ? base : 0) + 1;
    return prefix + String(n).padStart(pad, '0');
  }

  // SO-2026-, SO-2027-, …: each series starts again on 1 January.
  const yearly = (series) => `${series}-${dateOffset(0).slice(0, 4)}-`;

  function checkDate(value, label) {
    const iso = String(value || '');
    const date = /^20\d{2}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
    if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error(`Enter a valid ${label}.`);
  }

  // The total is always the sum of the rounded lines, so a document adds up as printed.
  const lineAmount = (it) => round2((Number(it.qty) || 0) * (Number(it.rate) || 0));

  function computeTotals(items, customerState) {
    const subtotal = round2((items || []).reduce((s, it) => s + lineAmount(it), 0));
    const intra = customerState === COMPANY_STATE;
    const cgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
    const sgst = intra ? round2(subtotal * GST_RATE / 2) : 0;
    const igst = intra ? 0 : round2(subtotal * GST_RATE);
    return { subtotal, cgst, sgst, igst, taxTotal: round2(cgst + sgst + igst), total: round2(subtotal + cgst + sgst + igst), intra };
  }

  // Landed rate (freight and tax included) of the newest accepted lot: for costing only.
  function latestRate(material) {
    const lot = row(
      "SELECT landed_rate FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted' ORDER BY received_at DESC, id DESC LIMIT 1",
      [material]
    );
    return lot ? lot.landed_rate : materialInfo(material).defaultRate;
  }

  // What the supplier last charged, before freight and tax: the rate to suggest on orders and receipts.
  // Suggesting the landed rate would add freight and tax a second time.
  function latestPurchaseRate(material) {
    const grn = row(
      `SELECT rate FROM goods_receipts WHERE LOWER(material) = LOWER(?) AND status = 'Confirmed' AND qc_result = 'Accepted' AND rate > 0
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [material]
    );
    return round2(grn ? grn.rate : materialInfo(material).defaultRate);
  }

  function availableStock(material) {
    if (material.toLowerCase() === 'bitumen') {
      return row("SELECT COALESCE(SUM(current_mt), 0) AS q FROM tanks WHERE category = 'bitumen'").q;
    }
    return row(
      "SELECT COALESCE(SUM(remaining_qty), 0) AS q FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted'",
      [material]
    ).q;
  }

  // Tank space booked for items waiting for QC: they are not in the tank or in stock yet, but there must be room if QC approves.
  function qcReservedMt(tankId) {
    const grn = row(
      `SELECT COALESCE(SUM(g.net_mt), 0) AS q FROM qc_requests q JOIN goods_receipts g ON g.id = q.ref_id
        WHERE q.kind = 'purchase' AND q.status = 'Pending' AND q.stock_posted = 0 AND g.tank_id = ?`, [Number(tankId)]).q;
    const batch = row(
      `SELECT COALESCE(SUM(b.finished_qty_mt), 0) AS q FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
        WHERE q.kind = 'production' AND q.status = 'Pending' AND q.stock_posted = 0 AND b.output_tank_id = ?`, [Number(tankId)]).q;
    return grn + batch;
  }

  function tankSpace(tank) {
    const reserved = qcReservedMt(tank.id);
    return { reserved, free: tank.capacity_mt - tank.current_mt - reserved };
  }

  function spaceError(tank, space, needed, what = 'The selected tank') {
    const reservedNote = space.reserved > 1e-9 ? ` (${space.reserved.toFixed(1)} MT is held for items waiting for QC)` : '';
    return new Error(`${what} has only ${Math.max(0, space.free).toFixed(1)} MT free${reservedNote}; ${needed.toFixed(2)} MT is needed.`);
  }

  // Spot receipts (no PO) waiting for QC: incoming material the planner must not order again.
  function underQcSpotQty(material) {
    return row(
      `SELECT COALESCE(SUM(CASE WHEN g.material = 'Bitumen' THEN g.net_mt ELSE g.net_mt * 1000 END), 0) AS q
         FROM goods_receipts g WHERE LOWER(g.material) = LOWER(?) AND g.status = 'Confirmed' AND g.qc_result = ? AND g.po_item_id IS NULL`,
      [material, QC_TAG]
    ).q;
  }

  // Still to come on purchase orders. A line counts as complete at 98%, as on the PO itself; material
  // already here and under QC is on its way in even when it is more than was ordered.
  function onOrderQty(material) {
    return rows(
      `SELECT i.*, p.status AS po_status, ${UNDER_QC_SQL} FROM po_items i JOIN purchase_orders p ON p.id = i.po_id
        WHERE LOWER(i.material) = LOWER(?) AND p.status != 'Cancelled'`,
      [material]
    ).reduce((s, i) => s + Math.max(poPending(i), i.under_qc_qty), 0);
  }

  const poPending = (item) => (item.received_qty < item.qty * 0.98 ? item.qty - item.received_qty : 0);

  function insertInvoiceRow(payload, { deductStock }) {
    const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
    if (!customer) throw new Error('Select a customer for this invoice.');
    const items = cleanDocItems(payload.items);
    const products = productsOf(items);

    if (deductStock) applyStockDeduction(items, products);

    const totals = computeTotals(items, customer.state);
    const invoiceNo = nextDocNo('invoices', 'invoice_no', yearly('INV'), 117);
    run(
      `INSERT INTO invoices (invoice_no, customer_id, so_id, invoice_date, due_date, status, subtotal, cgst, sgst, igst,
        total, amount_paid, vehicle_no, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        invoiceNo, customer.id, payload.soId ? Number(payload.soId) : null, payload.invoiceDate, payload.dueDate,
        payload.status, totals.subtotal, totals.cgst, totals.sgst, totals.igst, totals.total,
        Number(payload.amountPaid) || 0, payload.vehicleNo || '', payload.notes || '', payload.createdAt || nowStamp()
      ]
    );
    const invoiceId = row('SELECT last_insert_rowid() AS id').id;
    items.forEach((it) => {
      const product = products[it.productId];
      run(
        'INSERT INTO invoice_items (invoice_id, product_id, description, hsn, qty, rate, amount) VALUES (?,?,?,?,?,?,?)',
        [invoiceId, product.id, product.name, product.hsn, it.qty, it.rate, lineAmount(it)]
      );
    });
    return { invoiceId, invoiceNo, totals };
  }

  function productsOf(items) {
    const products = {};
    items.forEach((it) => { products[it.productId] = row('SELECT * FROM products WHERE id = ?', [it.productId]); });
    return products;
  }

  function applyStockDeduction(items, products) {
    const byCategory = {};
    items.forEach((it) => {
      const cat = products[it.productId].tank_category;
      byCategory[cat] = (byCategory[cat] || 0) + Number(it.qty);
    });
    Object.entries(byCategory).forEach(([cat, qty]) => {
      const tank = row('SELECT * FROM tanks WHERE category = ? ORDER BY current_mt DESC LIMIT 1', [cat]);
      if (!tank || tank.current_mt + 1e-9 < qty) {
        const label = cat === 'finished_pmb' ? 'PMB' : 'emulsion';
        const waiting = row(
          `SELECT COALESCE(SUM(b.finished_qty_mt), 0) AS q FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
             JOIN tanks t ON t.id = b.output_tank_id
            WHERE q.kind = 'production' AND q.status = 'Pending' AND q.stock_posted = 0 AND t.category = ?`, [cat]).q;
        const qcNote = waiting > 0 ? ` Another ${waiting.toFixed(2)} MT is waiting for QC approval.` : '';
        throw new Error(`Not enough finished ${label} in stock: ${qty.toFixed(2)} MT needed, ${(tank ? tank.current_mt : 0).toFixed(2)} MT available.${qcNote}`);
      }
      run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [qty, tank.id]);
    });
  }

  function insertPurchaseOrder({ supplierId, items, expectedDate, notes, source, status, createdAt, receivedQty }) {
    const clean = (items || []).filter((it) => Number(it.qty) !== 0);
    if (!row('SELECT id FROM suppliers WHERE id = ?', [Number(supplierId)])) throw new Error('Select a supplier.');
    if (!clean.length) throw new Error('Add at least one material with a quantity.');
    clean.forEach((it) => {
      if (!(Number(it.qty) > 0)) throw new Error(`Enter a quantity above 0 for ${it.material}.`);
      if (!(Number(it.rate) > 0)) throw new Error(`Enter a rate above ₹ 0 for ${it.material}.`);
    });
    if (expectedDate) checkDate(expectedDate, 'expected delivery date');
    const total = round2(clean.reduce((s, it) => s + lineAmount(it), 0));
    const poNo = nextDocNo('purchase_orders', 'po_no', yearly('PO'), 29);
    run(
      'INSERT INTO purchase_orders (po_no, supplier_id, status, source, expected_date, notes, total, created_at) VALUES (?,?,?,?,?,?,?,?)',
      [poNo, Number(supplierId), status || 'Open', source || 'Manual', expectedDate || '', notes || '', total, createdAt || nowStamp()]
    );
    const poId = row('SELECT last_insert_rowid() AS id').id;
    clean.forEach((it) => {
      const unit = materialInfo(it.material).unit;
      run(
        'INSERT INTO po_items (po_id, material, qty, unit, rate, amount, received_qty) VALUES (?,?,?,?,?,?,?)',
        [poId, it.material, Number(it.qty), unit, Number(it.rate), lineAmount(it), receivedQty ? Number(it.qty) : 0]
      );
    });
    return { poId, poNo };
  }

  function insertBom({ bomNo, name, productId, outputQty, description, components, createdAt }) {
    run(
      'INSERT INTO boms (bom_no, name, product_id, output_qty, output_unit, description, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
      [bomNo, name, Number(productId), Number(outputQty), 'MT', description || '', 'Active', createdAt || nowStamp()]
    );
    const bomId = row('SELECT last_insert_rowid() AS id').id;
    insertBomComponents(bomId, components);
    return bomId;
  }

  function insertBomComponents(bomId, components) {
    components.forEach((c) => {
      run(
        'INSERT INTO bom_components (bom_id, material, qty, unit, scrap_pct) VALUES (?,?,?,?,?)',
        [bomId, c.material, Number(c.qty), materialInfo(c.material).unit, Number(c.scrapPct) || 0]
      );
    });
  }

  function oldestLot(material, tankId) {
    const params = [material];
    let sql = `
      SELECT lot_no, landed_rate, remaining_qty, unit
      FROM raw_material_lots
      WHERE LOWER(material) = LOWER(?)
        AND remaining_qty > 0
        AND qc_status = 'Accepted'`;
    if (tankId) {
      sql += ' AND tank_id = ?';
      params.push(Number(tankId));
    }
    sql += ' ORDER BY received_at ASC, id ASC LIMIT 1';
    return row(sql, params) || { lot_no: 'Auto', landed_rate: 0, remaining_qty: 0, unit: '' };
  }

  const nextBatchNo = () => nextDocNo('production_batches', 'batch_no', yearly('B'), 1242);
  const nextGrnNo = () => nextDocNo('goods_receipts', 'grn_no', yearly('GRN'), 409);

  // LOT-BIT-261225-512: material, receipt date with the year, and the end of the receipt number.
  function lotNoFor(material, grnNo) {
    return `LOT-${materialInfo(material).code}-${nowStamp().slice(2, 10).replace(/-/g, '')}-${grnNo.slice(-3)}`;
  }

  function getDashboardData(range) {
    const tanks = rows('SELECT * FROM tanks ORDER BY id');
    const stats = {};
    rows('SELECT * FROM summary_stats').forEach((item) => { stats[item.key] = item.value; });
    const batches = rows("SELECT * FROM production_batches WHERE status != 'Draft' ORDER BY created_at DESC, id DESC")
      .map((batch) => {
        const additives = row(
          "SELECT COALESCE(SUM(qty), 0) AS total_kg FROM batch_materials WHERE batch_id = ? AND unit = 'kg'",
          [batch.id]
        );
        return { ...batch, additives_kg: additives.total_kg };
      });

    const dayCount = range === 'today' ? 1 : range === '7days' ? 7 : 30;
    const since = dateOffset(-(dayCount - 1));
    const filteredBatches = batches.filter((batch) => batch.created_at.slice(0, 10) >= since);
    // Drafts are batches an operator is still entering: the line is running them now.
    const drafts = rows("SELECT * FROM production_batches WHERE status = 'Draft' ORDER BY id DESC");

    // The trend comes from the batches themselves. Production counts only output QC has passed;
    // bitumen consumed counts every submitted batch, because the bitumen is used whatever QC decides.
    const byDay = {};
    batches.forEach((batch) => {
      const day = batch.created_at.slice(0, 10);
      const m = byDay[day] || (byDay[day] = { production_mt: 0, bitumen_consumed_mt: 0 });
      if (batch.status === 'Done') m.production_mt += batch.finished_qty_mt || 0;
      m.bitumen_consumed_mt += batch.bitumen_qty_mt || 0;
    });
    const metrics = [];
    for (let i = 29; i >= 0; i -= 1) {
      const day = dateOffset(-i);
      const m = byDay[day] || { production_mt: 0, bitumen_consumed_mt: 0 };
      metrics.push({ metric_date: day, production_mt: round2(m.production_mt), bitumen_consumed_mt: round2(m.bitumen_consumed_mt) });
    }

    // Batches QC rejected in the last two days, by the day of the decision (it can come days after production).
    const qcFails = rows(
      `SELECT b.* FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
        WHERE q.kind = 'production' AND q.status = 'Rejected' AND substr(q.decided_at, 1, 10) >= ? ORDER BY q.decided_at DESC`,
      [dateOffset(-2)]
    );

    return {
      tanks,
      stats,
      batches,
      filteredBatches,
      drafts,
      qcFails,
      sales: salesSummary(),
      metrics
    };
  }

  function getBatchContext(line, draftId) {
    const tanks = rows('SELECT * FROM tanks ORDER BY id');
    // Every open draft, then the last five submitted batches.
    const recentEntries = rows("SELECT * FROM production_batches WHERE line = ? AND status = 'Draft' ORDER BY id DESC", [line])
      .concat(rows("SELECT * FROM production_batches WHERE line = ? AND status != 'Draft' ORDER BY id DESC LIMIT 5", [line]));
    const fifoRates = {};
    MATERIALS.forEach((m) => { fifoRates[m.name] = m.purchasable ? oldestLot(m.name) : { lot_no: '—', landed_rate: m.defaultRate }; });
    const bitumenTankLots = {};
    tanks.filter((tank) => tank.category === 'bitumen').forEach((tank) => {
      bitumenTankLots[tank.id] = oldestLot('Bitumen', tank.id);
    });

    const draft = draftId
      ? row('SELECT * FROM production_batches WHERE id = ? AND status = ?', [Number(draftId), 'Draft'])
      : null;
    const draftMaterials = draft
      ? rows("SELECT * FROM batch_materials WHERE batch_id = ? AND material != 'Bitumen'", [draft.id])
      : [];

    return { tanks, recentEntries, nextBatchNo: nextBatchNo(), fifoRates, bitumenTankLots, draft, draftMaterials };
  }

  // Takes qty of a material from QC-accepted lots, oldest first. The lot the form showed is used first,
  // and when it runs out the rest comes from the next lots, as it does in a real tank. Null if short.
  function fifoDraw(material, qty, { tankId = null, preferredLot = null } = {}) {
    const params = [material];
    let sql = `SELECT * FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted' AND remaining_qty > 1e-9`;
    if (tankId) {
      sql += ' AND tank_id = ?';
      params.push(Number(tankId));
    }
    const lots = rows(`${sql} ORDER BY received_at ASC, id ASC`, params);
    const first = lots.findIndex((lot) => lot.lot_no === preferredLot);
    if (first > 0) lots.unshift(lots.splice(first, 1)[0]);
    let left = Number(qty) || 0;
    const draws = [];
    for (const lot of lots) {
      if (left <= 1e-9) break;
      const take = Math.min(left, lot.remaining_qty);
      draws.push({ lot, take });
      left -= take;
    }
    return { draws, short: Math.max(0, left), available: lots.reduce((s, lot) => s + lot.remaining_qty, 0) };
  }

  const LINE_OUTPUT = { 'Line 1': 'finished_emulsion', 'Line 2': 'finished_pmb' };

  // Checks a batch before it is submitted. Returns one entry per material, so two rows of the same material
  // are checked against the stock together, and the yield.
  function checkBatch(payload) {
    const bitumenQty = Number(payload.bitumenQty);
    const finishedQty = Number(payload.finishedQty);
    if (!(bitumenQty > 0) || !(finishedQty > 0)) throw new Error('Enter the bitumen and finished quantities; both must be more than 0.');
    if (!row('SELECT 1 AS x FROM products WHERE line = ? AND grade = ?', [payload.line, payload.grade])) {
      throw new Error(`Select a grade that is made on ${payload.line}.`);
    }
    const byMaterial = {};
    (payload.items || []).forEach((item) => {
      const qty = Number(item.qty) || 0;
      if (qty === 0) return;
      const name = String(item.material || '').trim();
      if (!name) throw new Error('One row has a quantity but no material. Choose the material or clear the quantity.');
      const info = MATERIALS.find((m) => m.name.toLowerCase() === name.toLowerCase());
      if (!info) throw new Error(`"${name}" is not in the material list.`);
      if (info.name === 'Bitumen') throw new Error('Enter bitumen in the "Bitumen qty" field, not as an additive.');
      if (qty < 0) throw new Error(`The quantity of ${info.name} cannot be negative.`);
      if (item.unit && item.unit !== info.unit) throw new Error(`${info.name} is kept in ${info.unit}. Enter its quantity in ${info.unit}.`);
      const entry = byMaterial[info.name] || (byMaterial[info.name] = { material: info.name, unit: info.unit, qty: 0, lotNo: item.lotNo });
      entry.qty += qty;
    });
    const items = Object.values(byMaterial);
    const inputKg = bitumenQty * 1000 + items.reduce((s, it) => s + it.qty, 0); // 1 L of water = 1 kg
    if (finishedQty * 1000 > inputKg + 1e-6) {
      throw new Error(`Finished quantity (${qtyText(finishedQty)} MT) is more than the raw material used (${qtyText(inputKg / 1000)} MT). Check the quantities.`);
    }
    return { items, yieldPct: round2((finishedQty * 100000) / inputKg) };
  }

  function saveBatch(payload) {
    const stamp = nowStamp();
    // A submitted batch waits for QC: finished goods reach the output tank only on QC approval.
    const status = payload.isSubmit ? QC_TAG : 'Draft';
    const qcStatus = 'Pending';
    return transaction(() => {
      const draftId = payload.draftId ? Number(payload.draftId) : null;
      let batchId = draftId;
      const checked = payload.isSubmit ? checkBatch(payload) : { items: payload.items || [], yieldPct: Number(payload.yieldPct) || 0 };

      if (draftId) {
        const draft = row('SELECT id FROM production_batches WHERE id = ? AND status = ?', [draftId, 'Draft']);
        if (!draft) throw new Error('This draft has already been submitted. Open the page again to start a new batch.');
        // The operator who started the batch stays on it, whoever submits it. It counts on the day it is submitted.
        run(
          `UPDATE production_batches SET line=?, grade=?, output_tank_id=?, bitumen_tank_id=?, bitumen_qty_mt=?,
            bitumen_temp_c=?, soap_ph=?, blending_temp_c=?, mixing_time_min=?, finished_qty_mt=?, start_time=?,
            end_time=?, qc_status=?, total_raw_cost=?, cost_per_mt=?, yield_pct=?, remarks=?, status=?,
            created_at = CASE WHEN ? THEN ? ELSE created_at END
            WHERE id=?`,
          [
            payload.line, payload.grade || '', payload.outputTankId, payload.bitumenTankId, payload.bitumenQty,
            payload.bitumenTemp, payload.soapPh, payload.blendTemp, payload.mixTime, payload.finishedQty,
            payload.startTime, payload.endTime, qcStatus, payload.totalCost, payload.costPerMt,
            checked.yieldPct, payload.remarks, status, payload.isSubmit ? 1 : 0, stamp, draftId
          ]
        );
        run('DELETE FROM batch_materials WHERE batch_id = ?', [draftId]);
      } else {
        run(
          `INSERT INTO production_batches (batch_no, line, grade, output_tank_id, bitumen_tank_id, bitumen_qty_mt,
            bitumen_temp_c, soap_ph, blending_temp_c, mixing_time_min, finished_qty_mt, start_time, end_time,
            qc_status, total_raw_cost, cost_per_mt, yield_pct, operator_name, remarks, status, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            nextBatchNo(), payload.line, payload.grade || '', payload.outputTankId, payload.bitumenTankId,
            payload.bitumenQty, payload.bitumenTemp, payload.soapPh, payload.blendTemp, payload.mixTime,
            payload.finishedQty, payload.startTime, payload.endTime, qcStatus, payload.totalCost,
            payload.costPerMt, checked.yieldPct, payload.operatorName || 'Operator', payload.remarks,
            status, stamp
          ]
        );
        batchId = row('SELECT last_insert_rowid() AS id').id;
      }

      const addMaterial = (material, lotNo, qty, unit, rate, cost) => run(
        'INSERT INTO batch_materials (batch_id, material, lot_no, qty, unit, rate, cost) VALUES (?,?,?,?,?,?,?)',
        [batchId, material, lotNo, qty, unit, rate, cost]
      );

      if (!payload.isSubmit) {
        // A draft only records what the operator has entered so far; no stock moves.
        addMaterial('Bitumen', payload.bitumenLotNo, payload.bitumenQty, 'MT', payload.bitumenRate, payload.bitumenCost);
        checked.items.forEach((item) => addMaterial(item.material, item.lotNo || '', item.qty, item.unit || '', item.rate || 0, item.cost || 0));
        return { batchId, batchNo: batchNoOf(batchId), qcRequestId: null, qcNo: null };
      }

      const source = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.bitumenTankId, 'bitumen']);
      const output = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.outputTankId, LINE_OUTPUT[payload.line] || '']);
      if (!source || source.current_mt + 1e-9 < payload.bitumenQty) {
        throw new Error('The selected bitumen tank does not have enough stock.');
      }
      if (!output) throw new Error(`Select an output tank for ${payload.line}.`);
      const outSpace = tankSpace(output);
      if (outSpace.free + 1e-9 < payload.finishedQty) {
        throw spaceError(output, outSpace, payload.finishedQty, 'The selected output tank does not have enough free capacity. It');
      }

      const bitumen = fifoDraw('Bitumen', payload.bitumenQty, { tankId: payload.bitumenTankId, preferredLot: payload.bitumenLotNo });
      if (bitumen.short > 1e-6) {
        throw new Error(`${source.name} has only ${bitumen.available.toFixed(2)} MT of QC-accepted bitumen; ${Number(payload.bitumenQty).toFixed(2)} MT is needed.`);
      }
      const additives = [];
      let waterCost = 0;
      checked.items.forEach((item) => {
        if (item.material === 'Water') {
          // Water is a plant utility: no lot and no stock, charged at a fixed rate.
          const rate = materialInfo('Water').defaultRate;
          waterCost = round2(item.qty * rate);
          addMaterial('Water', '—', item.qty, item.unit, rate, waterCost);
          return;
        }
        const draw = fifoDraw(item.material, item.qty, { preferredLot: item.lotNo });
        if (draw.short > 1e-6) {
          throw new Error(`Only ${Math.round(draw.available)} ${item.unit} of QC-accepted ${item.material} is in stock; ${item.qty} ${item.unit} is needed.`);
        }
        additives.push({ item, draws: draw.draws });
      });

      // Raw material is used up now, lot by lot; the finished output is added when QC approves.
      let totalCost = waterCost;
      const consume = ({ lot, take }, material) => {
        const cost = round2(take * lot.landed_rate);
        totalCost += cost;
        addMaterial(material, lot.lot_no, Math.round(take * 10000) / 10000, lot.unit, lot.landed_rate, cost);
        run('UPDATE raw_material_lots SET remaining_qty = remaining_qty - ? WHERE id = ?', [take, lot.id]);
        // Additives are stored in kg; their store tanks are tracked in MT.
        if (material !== 'Bitumen' && lot.tank_id) {
          run('UPDATE tanks SET current_mt = MAX(current_mt - ?, 0) WHERE id = ?', [lot.unit === 'MT' ? take : take / 1000, lot.tank_id]);
        }
      };
      bitumen.draws.forEach((d) => consume(d, 'Bitumen'));
      run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [payload.bitumenQty, payload.bitumenTankId]);
      additives.forEach(({ item, draws }) => draws.forEach((d) => consume(d, item.material)));

      // The cost sheet is what the lots actually cost, which can differ from the form's preview when a lot ran out.
      totalCost = round2(totalCost);
      run('UPDATE production_batches SET total_raw_cost = ?, cost_per_mt = ? WHERE id = ?',
        [totalCost, payload.finishedQty > 0 ? round2(totalCost / payload.finishedQty) : 0, batchId]);

      const qc = insertQcRequest('production', batchId, payload.operatorName || 'Operator', stamp);
      return { batchId, batchNo: batchNoOf(batchId), qcRequestId: qc.id, qcNo: qc.qcNo };
    });
  }

  const batchNoOf = (id) => row('SELECT batch_no FROM production_batches WHERE id = ?', [id]).batch_no;

  function getGrnContext(draftId) {
    const suppliers = rows('SELECT * FROM suppliers ORDER BY name');
    const rawTanks = rows("SELECT * FROM tanks WHERE category IN ('bitumen','chemical','polymer') ORDER BY id");
    rawTanks.forEach((t) => { t.under_qc_mt = qcReservedMt(t.id); });
    const recentReceipts = rows("SELECT * FROM goods_receipts WHERE status != 'Draft' ORDER BY id DESC LIMIT 5");
    const drafts = rows("SELECT * FROM goods_receipts WHERE status = 'Draft' ORDER BY id DESC");
    const draft = drafts.find((g) => g.id === Number(draftId)) || null;
    const purchaseRates = {};
    MATERIALS.filter((m) => m.purchasable).forEach((m) => { purchaseRates[m.name] = latestPurchaseRate(m.name); });
    return { suppliers, rawTanks, recentReceipts, drafts, draft, nextGrnNo: nextGrnNo(), purchaseRates, openPoItems: getOpenPoItems() };
  }

  function deleteReceiptDraft(id) {
    return transaction(() => {
      if (!row("SELECT 1 AS x FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(id)])) throw new Error('Only a draft receipt can be deleted.');
      run('DELETE FROM goods_receipts WHERE id = ?', [Number(id)]);
      return { ok: true };
    });
  }

  function saveReceipt(payload) {
    const now = nowStamp();
    const grossKg = Number(payload.grossKg) || 0;
    const tareKg = Number(payload.tareKg) || 0;
    const netMt = Math.max(0, (grossKg - tareKg) / 1000);
    const isBitumen = payload.material === 'Bitumen';
    const units = isBitumen ? netMt : netMt * 1000;
    const rate = Number(payload.rate) || 0;
    const freight = Number(payload.freight) || 0;
    const tax = Number(payload.tax) || 0;
    const landed = units > 0 ? rate + (freight + tax) / units : rate;
    const qtyForLot = isBitumen ? netMt : netMt * 1000;
    const unitForLot = isBitumen ? 'MT' : 'kg';
    const expectedCategory = isBitumen ? 'bitumen' : payload.material === 'Polymer' ? 'polymer' : 'chemical';

    return transaction(() => {
      if (!MATERIALS.some((m) => m.purchasable && m.name === payload.material)) throw new Error('Choose a material from the list.');
      if (!row('SELECT 1 AS x FROM suppliers WHERE id = ?', [Number(payload.supplierId)])) throw new Error('Select a supplier.');
      if ([grossKg, tareKg, rate, freight, tax, Number(payload.challanQty) || 0].some((n) => n < 0)) {
        throw new Error('Weights, rate and charges cannot be negative.');
      }
      const tank = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.tankId, expectedCategory]);
      if (!tank) throw new Error('Select a storage tank that matches this material.');
      if (payload.isConfirm && (netMt <= 0 || grossKg < tareKg)) {
        throw new Error('Net received quantity must be greater than zero and gross weight must exceed tare weight.');
      }
      if (payload.isConfirm) {
        if (!String(payload.challanNo || '').trim() || !String(payload.vehicleNo || '').trim()) {
          throw new Error('Enter the challan number and the vehicle number.');
        }
        if (!(rate > 0)) throw new Error('Enter the rate; it must be more than ₹ 0.');
        const space = tankSpace(tank);
        if (space.free + 1e-9 < netMt) throw spaceError(tank, space, netMt);
      }

      // Saving an opened draft replaces it and keeps its receipt number.
      const draft = payload.draftId ? row("SELECT * FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(payload.draftId)]) : null;
      if (payload.draftId && !draft) throw new Error('This draft receipt has already been confirmed or deleted.');
      const grnNo = draft ? draft.grn_no : nextGrnNo();
      const lotNo = lotNoFor(payload.material, grnNo);
      if (draft) run('DELETE FROM goods_receipts WHERE id = ?', [draft.id]);

      // Every confirmed receipt goes to QC; stock and the PO line move only when QC approves it.
      const status = payload.isConfirm ? 'Confirmed' : 'Draft';
      const qcResult = payload.isConfirm ? QC_TAG : 'Pending';
      run(
        `INSERT INTO goods_receipts (grn_no, lot_no, material, supplier_id, challan_no, vehicle_no, challan_qty_mt,
          gross_kg, tare_kg, net_mt, rate, freight, non_claimable_tax, landed_cost_per_unit, grade_viscosity, temp_c,
          test_cert_name, qc_result, tank_id, remarks, status, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          grnNo, lotNo, payload.material, payload.supplierId, payload.challanNo, payload.vehicleNo,
          payload.challanQty, grossKg, tareKg, netMt, rate, freight, tax, landed, payload.grade, payload.tempC,
          payload.certName, qcResult, payload.tankId, payload.remarks, status, now
        ]
      );

      const grnId = row('SELECT last_insert_rowid() AS id').id;
      if (payload.poItemId) {
        const poItem = row(
          `SELECT i.*, p.status AS po_status, p.supplier_id, p.po_no FROM po_items i JOIN purchase_orders p ON p.id = i.po_id WHERE i.id = ?`,
          [Number(payload.poItemId)]
        );
        if (!poItem || !['Open', 'Partially received'].includes(poItem.po_status)) {
          throw new Error('The selected purchase order line is no longer open.');
        }
        if (poItem.material.toLowerCase() !== String(payload.material).toLowerCase()) {
          throw new Error(`The selected PO line is for ${poItem.material}, not ${payload.material}.`);
        }
        if (poItem.supplier_id !== Number(payload.supplierId)) {
          throw new Error(`${poItem.po_no} was placed with another supplier. Choose that supplier, or receive this as a spot purchase.`);
        }
        run('UPDATE goods_receipts SET po_item_id = ? WHERE id = ?', [poItem.id, grnId]);
      }

      let qc = null;
      if (payload.isConfirm) {
        // The lot exists for tracing but is not usable (FIFO reads only Accepted lots) until QC approves it.
        run(
          `INSERT INTO raw_material_lots (lot_no, material, supplier_id, tank_id, received_qty, remaining_qty, unit,
            landed_rate, received_at, qc_status) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            lotNo, payload.material, payload.supplierId, payload.tankId, qtyForLot, qtyForLot,
            unitForLot, landed, now, QC_TAG
          ]
        );
        qc = insertQcRequest('purchase', grnId, payload.receivedBy || 'Stores', now);
      }
      return { ok: true, grnId, grnNo, lotNo, qcRequestId: qc ? qc.id : null, qcNo: qc ? qc.qcNo : null };
    });
  }

  // ---------- Quality control: receipts and batches wait here until QC approves or rejects them ----------

  function insertQcRequest(kind, refId, requestedBy, requestedAt, stockPosted = false) {
    const qcNo = nextDocNo('qc_requests', 'qc_no', yearly('QC'), 0, 5);
    run('INSERT INTO qc_requests (qc_no, kind, ref_id, status, requested_by, requested_at, stock_posted) VALUES (?,?,?,?,?,?,?)',
      [qcNo, kind, Number(refId), 'Pending', requestedBy || '', requestedAt || nowStamp(), stockPosted ? 1 : 0]);
    return { id: row('SELECT last_insert_rowid() AS id').id, qcNo };
  }

  // Anything tagged "Under QC" must be in the QC queue, including rows from older or seeded databases.
  function ensureQcRequests() {
    // The old flow left QC open in two ways; both now belong in the QC queue so QC can close them.
    //  - Receipts on "Hold" (re-test pending): not in stock, exactly like a receipt under QC.
    rows("SELECT * FROM goods_receipts WHERE status = 'Confirmed' AND qc_result = 'Hold' ORDER BY id").forEach((g) => {
      run('UPDATE goods_receipts SET qc_result = ? WHERE id = ?', [QC_TAG, g.id]);
      run("UPDATE raw_material_lots SET qc_status = ? WHERE lot_no = ? AND qc_status = 'Hold'", [QC_TAG, g.lot_no]);
    });
    //  - Batches "In progress" with QC pending: their output was already put into the tank, so the request
    //    is flagged stock_posted. Approving changes no stock; rejecting takes the output back out.
    rows("SELECT * FROM production_batches WHERE status = 'In progress' AND qc_status = 'Pending' ORDER BY id").forEach((b) => {
      run('UPDATE production_batches SET status = ? WHERE id = ?', [QC_TAG, b.id]);
      insertQcRequest('production', b.id, b.operator_name, b.created_at, true);
    });

    rows(`SELECT g.* FROM goods_receipts g WHERE g.status = 'Confirmed' AND g.qc_result = ?
           AND NOT EXISTS (SELECT 1 FROM qc_requests q WHERE q.kind = 'purchase' AND q.ref_id = g.id) ORDER BY g.id`, [QC_TAG])
      .forEach((g) => insertQcRequest('purchase', g.id, 'Stores', g.created_at));
    rows(`SELECT b.* FROM production_batches b WHERE b.status = ?
           AND NOT EXISTS (SELECT 1 FROM qc_requests q WHERE q.kind = 'production' AND q.ref_id = b.id) ORDER BY b.id`, [QC_TAG])
      .forEach((b) => insertQcRequest('production', b.id, b.operator_name, b.created_at));
  }

  function getQcRequests() {
    const purchase = rows(
      `SELECT q.*, g.grn_no, g.lot_no, g.material, g.net_mt, g.challan_no, g.vehicle_no, g.challan_qty_mt, g.grade_viscosity,
              g.temp_c, g.test_cert_name, g.landed_cost_per_unit, g.remarks AS source_remarks, g.tank_id, g.qc_result,
              s.name AS supplier_name, t.name AS tank_name, p.po_no
         FROM qc_requests q JOIN goods_receipts g ON g.id = q.ref_id
         LEFT JOIN suppliers s ON s.id = g.supplier_id LEFT JOIN tanks t ON t.id = g.tank_id
         LEFT JOIN po_items pi ON pi.id = g.po_item_id LEFT JOIN purchase_orders p ON p.id = pi.po_id
        WHERE q.kind = 'purchase' ORDER BY q.id DESC`
    ).map((r) => {
      const isBitumen = r.material === 'Bitumen';
      return { ...r, qty: isBitumen ? r.net_mt : round2(r.net_mt * 1000), unit: isBitumen ? 'MT' : 'kg' };
    });
    const production = rows(
      `SELECT q.*, b.batch_no, b.line, b.grade, b.finished_qty_mt, b.bitumen_qty_mt, b.yield_pct, b.cost_per_mt,
              b.total_raw_cost, b.operator_name, b.remarks AS source_remarks, b.soap_ph, b.bitumen_temp_c,
              b.blending_temp_c, b.mixing_time_min, b.start_time, b.end_time, b.output_tank_id, t.name AS tank_name
         FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id LEFT JOIN tanks t ON t.id = b.output_tank_id
        WHERE q.kind = 'production' ORDER BY q.id DESC`
    );
    return { purchase, production };
  }

  function qcPendingCounts() {
    const counts = { purchase: 0, production: 0 };
    rows(`SELECT q.kind, COUNT(*) AS c FROM qc_requests q
           WHERE q.status = 'Pending'
             AND ((q.kind = 'purchase' AND EXISTS (SELECT 1 FROM goods_receipts g WHERE g.id = q.ref_id))
               OR (q.kind = 'production' AND EXISTS (SELECT 1 FROM production_batches b WHERE b.id = q.ref_id)))
           GROUP BY q.kind`)
      .forEach((r) => { counts[r.kind] = r.c; });
    return { ...counts, total: counts.purchase + counts.production };
  }

  function decideQc(payload) {
    return transaction(() => {
      const req = row('SELECT * FROM qc_requests WHERE id = ?', [Number(payload.requestId)]);
      if (!req) throw new Error('QC request not found.');
      if (req.status !== 'Pending') throw new Error(`${req.qc_no} has already been ${req.status.toLowerCase()}.`);
      const decision = payload.decision;
      if (!['Approved', 'Rejected'].includes(decision)) throw new Error('Choose approve or reject.');
      const remarks = String(payload.remarks || '').trim();
      if (!remarks) throw new Error('Enter QC remarks. The item stays under QC until remarks and a QC file are added.');
      const fileName = String(payload.fileName || '').trim();
      if (!fileName) throw new Error('Attach the QC report file. The item stays under QC until remarks and a QC file are added.');
      if (!['QC', 'Manager'].includes(payload.role)) throw new Error('Only QC staff or a manager can approve or reject.');
      const approved = decision === 'Approved';

      if (req.kind === 'purchase') {
        const grn = row('SELECT * FROM goods_receipts WHERE id = ?', [req.ref_id]);
        if (!grn) throw new Error('The goods receipt for this QC request no longer exists.');
        if (grn.status !== 'Confirmed' || grn.qc_result !== QC_TAG) {
          throw new Error(`${grn.grn_no} is no longer waiting for QC (it is ${String(grn.qc_result).toLowerCase()}).`);
        }
        if (approved) {
          const tank = row('SELECT * FROM tanks WHERE id = ?', [grn.tank_id]);
          if (!tank) throw new Error('The receiving tank for this goods receipt no longer exists.');
          const free = tank.capacity_mt - tank.current_mt;
          if (free + 1e-9 < grn.net_mt) {
            throw new Error(`${tank.name} has only ${free.toFixed(1)} MT free for ${grn.net_mt.toFixed(2)} MT. Make room before approving.`);
          }
          run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [grn.net_mt, tank.id]);
          if (grn.po_item_id) {
            const poItem = row(
              'SELECT i.*, p.status AS po_status FROM po_items i JOIN purchase_orders p ON p.id = i.po_id WHERE i.id = ?',
              [grn.po_item_id]
            );
            // Also record over-deliveries on a PO that an earlier receipt already closed; skip cancelled POs.
            if (poItem && poItem.po_status !== 'Cancelled') {
              const qty = grn.material === 'Bitumen' ? grn.net_mt : grn.net_mt * 1000;
              run('UPDATE po_items SET received_qty = received_qty + ? WHERE id = ?', [qty, poItem.id]);
              refreshPoStatus(poItem.po_id);
            }
          }
        }
        const result = approved ? 'Accepted' : 'Rejected';
        run('UPDATE goods_receipts SET qc_result = ? WHERE id = ?', [result, grn.id]);
        if (row('SELECT 1 AS x FROM raw_material_lots WHERE lot_no = ?', [grn.lot_no])) {
          run('UPDATE raw_material_lots SET qc_status = ? WHERE lot_no = ?', [result, grn.lot_no]);
        } else {
          // Old "Hold" receipts may have no lot yet: create it so approved stock is traceable and usable.
          const isBitumen = grn.material === 'Bitumen';
          const qty = isBitumen ? grn.net_mt : grn.net_mt * 1000;
          run(
            `INSERT INTO raw_material_lots (lot_no, material, supplier_id, tank_id, received_qty, remaining_qty, unit,
              landed_rate, received_at, qc_status) VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [grn.lot_no, grn.material, grn.supplier_id, grn.tank_id, qty, qty, isBitumen ? 'MT' : 'kg',
              grn.landed_cost_per_unit, grn.created_at, result]
          );
        }
      } else if (req.kind === 'production') {
        const batch = row('SELECT * FROM production_batches WHERE id = ?', [req.ref_id]);
        if (!batch) throw new Error('The production batch for this QC request no longer exists.');
        if (batch.status !== QC_TAG) throw new Error(`${batch.batch_no} is no longer waiting for QC (it is ${String(batch.status).toLowerCase()}).`);
        if (req.stock_posted) {
          // Old-flow batch: its output is already in the tank. Rejecting takes it back out, if it is still there.
          if (!approved) {
            const tank = row('SELECT * FROM tanks WHERE id = ?', [batch.output_tank_id]);
            if (!tank || tank.current_mt + 1e-9 < batch.finished_qty_mt) {
              throw new Error(`Only ${(tank ? tank.current_mt : 0).toFixed(2)} MT is left in ${tank ? tank.name : 'the output tank'}; part of ${batch.batch_no} may already be dispatched. Record a sales return for it, then reject.`);
            }
            run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [batch.finished_qty_mt, tank.id]);
          }
        } else if (approved) {
          const tank = row('SELECT * FROM tanks WHERE id = ?', [batch.output_tank_id]);
          if (!tank) throw new Error('The output tank for this batch no longer exists.');
          const free = tank.capacity_mt - tank.current_mt;
          if (free + 1e-9 < batch.finished_qty_mt) {
            throw new Error(`${tank.name} has only ${free.toFixed(1)} MT free for ${batch.finished_qty_mt.toFixed(2)} MT. Make room before approving.`);
          }
          run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [batch.finished_qty_mt, tank.id]);
        }
        run('UPDATE production_batches SET status = ?, qc_status = ? WHERE id = ?',
          [approved ? 'Done' : 'QC fail', approved ? 'Pass' : 'Fail', batch.id]);
      } else {
        throw new Error('Unknown QC request type.');
      }

      run(
        `UPDATE qc_requests SET status = ?, remarks = ?, file_name = ?, file_type = ?, file_size = ?, file_key = ?,
           decided_by = ?, decided_at = ? WHERE id = ?`,
        [decision, remarks, fileName, payload.fileType || '', Number(payload.fileSize) || 0, payload.fileKey || '',
          payload.decidedBy || '', nowStamp(), req.id]
      );
      return { ok: true, qcNo: req.qc_no, status: decision };
    });
  }

  // ---------- Demo data: master records plus a simulated plant history that ends now ----------
  //
  // Nothing below writes stock, QC or money figures directly. The history is replayed through the same
  // functions the screens use (receipt → QC → lot, batch → QC → tank, challan → invoice → payment), with
  // the clock moved to the time each step happened. That keeps every screen in step: tank levels equal
  // the accepted lots, the QC queue holds exactly what is not yet in stock, and receivables equal
  // invoices minus payments.

  const DEMO_PRODUCTION_DAYS = 45; // days of plant history, today included
  const DAY_MS = 86400000;
  const MIN_MS = 60000;
  const dayNumber = (iso) => Number(String(iso).replace(/-/g, ''));

  function statValue(key) {
    const found = row('SELECT value FROM summary_stats WHERE key = ?', [key]);
    return found ? found.value : null;
  }

  function setStat(key, value) {
    run('INSERT OR REPLACE INTO summary_stats (key, value) VALUES (?, ?)', [key, value]);
  }

  function seedMasters() {
    database.exec(`
      INSERT INTO tanks (id, name, category, capacity_mt, current_mt, reorder_pct, unit) VALUES
        (1, 'Bitumen tank 1', 'bitumen', 100, 0, 25, 'MT'),
        (2, 'Bitumen tank 2', 'bitumen', 100, 0, 25, 'MT'),
        (3, 'Chemical store', 'chemical', 20, 0, 30, 'MT'),
        (4, 'Polymer store', 'polymer', 20, 0, 25, 'MT'),
        (5, 'Emulsion storage tank', 'finished_emulsion', 80, 0, 15, 'MT'),
        (6, 'PMB storage tank', 'finished_pmb', 80, 0, 15, 'MT');

      INSERT INTO suppliers (id, name, code) VALUES
        (1, 'IndianOil Bitumen Supply', 'IOCL'),
        (2, 'BPCL Petrochem Division', 'BPCL'),
        (3, 'Kraton Polymers India', 'KRATON'),
        (4, 'AkzoNobel Surfactants', 'AKZO'),
        (5, 'Reliance PetroSpecialities', 'RIL');

      INSERT INTO products (id, code, name, line, grade, tank_category, unit, rate, hsn) VALUES
        (1, 'EM-RS', 'Cationic Bitumen Emulsion RS-1', 'Line 1', 'RS', 'finished_emulsion', 'MT', 38500, '27150090'),
        (2, 'EM-MS', 'Cationic Bitumen Emulsion MS', 'Line 1', 'MS', 'finished_emulsion', 'MT', 39500, '27150090'),
        (3, 'EM-SS', 'Cationic Bitumen Emulsion SS-1', 'Line 1', 'SS', 'finished_emulsion', 'MT', 37800, '27150090'),
        (4, 'PMB-40', 'Polymer Modified Bitumen PMB 40', 'Line 2', 'PMB 40', 'finished_pmb', 'MT', 64000, '27150090'),
        (5, 'PMB-70', 'Polymer Modified Bitumen PMB 70', 'Line 2', 'PMB 70', 'finished_pmb', 'MT', 62000, '27150090'),
        (6, 'PMB-120', 'Polymer Modified Bitumen PMB 120', 'Line 2', 'PMB 120', 'finished_pmb', 'MT', 60500, '27150090');

      INSERT INTO customers (id, name, gstin, state, city, terms_days, phone) VALUES
        (1, 'Deccan Highways Infra Pvt. Ltd.', '27AABCD1234E1Z5', 'Maharashtra', 'Pune', 30, '+91 20 4000 1100'),
        (2, 'Sabarmati Roadways Construction', '24AAFCS5678K1Z2', 'Gujarat', 'Ahmedabad', 30, '+91 79 4000 2200'),
        (3, 'Konkan Expressway Builders LLP', '27AAKFK9012L1Z8', 'Maharashtra', 'Ratnagiri', 45, '+91 2352 400 330'),
        (4, 'Narmada Infra Projects Ltd.', '23AACCN3456M1Z1', 'Madhya Pradesh', 'Indore', 30, '+91 731 400 4400'),
        (5, 'Western Ghats Paving Co.', '27AAGFW7890N1Z4', 'Maharashtra', 'Kolhapur', 15, '+91 231 400 5500'),
        (6, 'Vidarbha Road Projects Pvt. Ltd.', '27AADCV2468P1Z6', 'Maharashtra', 'Nagpur', 30, '+91 712 400 6600'),
        (7, 'Goa Infra & Paving Works', '30AAHFG1357Q1Z9', 'Goa', 'Margao', 30, '+91 832 400 7700'),
        (8, 'Malwa Highway Constructions', '23AAECM8642R1Z3', 'Madhya Pradesh', 'Bhopal', 45, '+91 755 400 8800');

      INSERT INTO summary_stats (key, value) VALUES
        ('line1_target_mt', 40),
        ('line2_target_mt', 25),
        ('user_changes', 0);
    `);

    const boms = [
      { name: 'RS-1 rapid setting emulsion', productId: 1, outputQty: 10, description: 'Standard cationic RS-1 recipe for tack coat.', components: [
        { material: 'Bitumen', qty: 6.3, scrapPct: 1 }, { material: 'Water', qty: 3600, scrapPct: 0 },
        { material: 'Emulsifier', qty: 180, scrapPct: 2 }, { material: 'Acid', qty: 75, scrapPct: 1 }] },
      { name: 'MS medium setting emulsion', productId: 2, outputQty: 10, description: 'Latex-modified MS grade for premix carpet.', components: [
        { material: 'Bitumen', qty: 6.5, scrapPct: 1 }, { material: 'Water', qty: 3300, scrapPct: 0 },
        { material: 'Emulsifier', qty: 140, scrapPct: 2 }, { material: 'Acid', qty: 60, scrapPct: 1 },
        { material: 'Latex', qty: 100, scrapPct: 1.5 }] },
      { name: 'PMB 70 standard blend', productId: 5, outputQty: 10, description: 'SBS-modified PMB 70 for wearing course.', components: [
        { material: 'Bitumen', qty: 9.55, scrapPct: 0.5 }, { material: 'Polymer', qty: 320, scrapPct: 1.5 },
        { material: 'Extender oil', qty: 150, scrapPct: 1 }, { material: 'Stabiliser', qty: 20, scrapPct: 0 }] },
      { name: 'PMB 40 high-polymer blend', productId: 4, outputQty: 10, description: 'Higher SBS loading for heavy-traffic corridors.', components: [
        { material: 'Bitumen', qty: 9.4, scrapPct: 0.5 }, { material: 'Polymer', qty: 450, scrapPct: 1.5 },
        { material: 'Extender oil', qty: 150, scrapPct: 1 }, { material: 'Stabiliser', qty: 25, scrapPct: 0 }] }
    ];
    boms.forEach((bom, i) => insertBom({ ...bom, bomNo: `BOM-${String(i + 1).padStart(5, '0')}`, createdAt: `${dateOffset(-120 + i * 9)} 10:00` }));
  }

  // Deterministic random numbers, so the demo (and the tests) get the same plant every time.
  function seededRandom(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Returns the number of planned steps that could not be carried out (0 for a healthy history).
  function simulatePlant() {
    const rand = seededRandom(20261220);
    const between = (a, b) => a + rand() * (b - a);
    const whole = (a, b) => Math.floor(between(a, b + 1));
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const chance = (p) => rand() < p;
    const weighted = (pairs) => {
      let r = rand() * pairs.reduce((s, [, w]) => s + w, 0);
      for (const [value, w] of pairs) {
        r -= w;
        if (r <= 0) return value;
      }
      return pairs[pairs.length - 1][0];
    };

    // ----- Time. Every day runs on plant hours; today is squeezed into the part of the day that has
    // passed, so the demo always shows a full working day so far and nothing in the future.
    // All times here are Indian wall-clock time, like now().
    const realNow = now().getTime();
    const todayStart = Math.floor(realNow / DAY_MS) * DAY_MS;
    const TODAY_LAST = 17 * 60;
    const squeeze = Math.max(0.02, Math.min(1, ((realNow - todayStart) / MIN_MS - 15) / TODAY_LAST));
    const hm = (h, m = 0) => h * 60 + m;
    const at = (day, minutes) => todayStart + day * DAY_MS + (day === 0 ? minutes * squeeze : minutes) * MIN_MS;
    const later = (t, minutes) => t + (t >= todayStart ? minutes * squeeze : minutes) * MIN_MS;
    const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
    const timeOf = (t) => new Date(t).toISOString().slice(11, 16);
    const addDays = (iso, days) => isoOf(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS);
    const todayIso = isoOf(todayStart);
    const limit = realNow - MIN_MS;

    const FIRST_DAY = -(DEMO_PRODUCTION_DAYS + 2); // receipts start two days early to fill the tanks
    const PROD_FROM = -(DEMO_PRODUCTION_DAYS - 1);
    const SALES_FROM = PROD_FROM + 1;
    // Work handed in after this time today is still waiting for QC.
    const QC_CUTOFF_TODAY = hm(14);

    // ----- Event queue, processed in time order. Anything later than now never happens.
    const queue = [];
    let order = 0;
    let skipped = 0;
    const schedule = (t, fn) => {
      if (t <= limit) queue.push({ t, order: order++, fn });
    };
    const withClock = (t, fn) => {
      const saved = clockMs;
      clockMs = t;
      try {
        return fn();
      } finally {
        clockMs = saved;
      }
    };
    // A step that can wait for stock or tank space is tried again a little later.
    const retrying = (fn, tries = 5, gap = 90) => function attempt() {
      try {
        fn();
      } catch (err) {
        if (tries > 1) schedule(later(clockMs, gap), retrying(fn, tries - 1, gap));
        else skipped += 1;
      }
    };

    // ----- People
    const STORES = 'P. Gaikwad';
    const QC_STAFF = ['S. Kulkarni', 'S. Kulkarni', 'M. Iyer'];
    const SALES = 'V. Deshmukh';
    const OPERATORS = { 'Line 1': ['R. Sharma', 'K. Jadhav'], 'Line 2': ['A. Patel', 'S. Khan'] };
    const DRIVERS = ['S. Jadhav', 'R. Pawar', 'M. Shaikh', 'D. Yadav', 'B. Singh', 'K. Patil', 'A. Gawde', 'N. Chauhan'];
    const letters = () => String.fromCharCode(65 + whole(0, 25)) + String.fromCharCode(65 + whole(0, 25));
    const plate = (prefix) => `${prefix}-${letters()}-${whole(1000, 9999)}`;

    const decideLater = (submitT, day, nominal, delay, requestId, approve, remarks, fileName) => {
      if (day === 0 && nominal >= QC_CUTOFF_TODAY) return; // still in the lab
      schedule(later(submitT, delay), retrying(() => decideQc({
        role: 'QC', requestId, decision: approve ? 'Approved' : 'Rejected', remarks, fileName,
        fileType: 'application/pdf', fileSize: whole(80, 420) * 1024, decidedBy: pick(QC_STAFF)
      }), 6, 60));
    };

    // ----- Bitumen: a rate-contract PO per supplier per fortnight (prices are revised on the 1st and 16th)
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fortnightOf = (iso) => {
      const [y, m, d] = iso.split('-').map(Number);
      const firstHalf = d <= 15;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const ym = iso.slice(0, 7);
      return {
        key: `${ym}-${firstHalf ? 'A' : 'B'}`, index: y * 24 + (m - 1) * 2 + (firstHalf ? 0 : 1),
        start: `${ym}-${firstHalf ? '01' : '16'}`, end: `${ym}-${firstHalf ? '15' : String(lastDay).padStart(2, '0')}`,
        label: `${firstHalf ? 1 : 16}–${firstHalf ? 15 : lastDay} ${MONTHS[m - 1]}`
      };
    };
    const currentFortnight = fortnightOf(todayIso).index;
    const bitumenRate = (f, supplierId) => 48500 - (currentFortnight - f.index) * 420 + (supplierId === 2 ? 650 : 0);
    const bitumenPos = {};
    const openBitumenPos = (iso, t) => {
      const f = fortnightOf(iso);
      if (bitumenPos[f.key]) return;
      bitumenPos[f.key] = { f, items: {} };
      [1, 2].forEach((supplierId) => {
        const rate = bitumenRate(f, supplierId);
        const created = Math.min(limit, Date.parse(`${f.start}T07:30:00Z`) + (supplierId - 1) * 20 * MIN_MS);
        const [po] = withClock(created, () => createPurchaseOrders([{ material: 'Bitumen', qty: 1000, rate, supplierId }],
          { source: 'Manual', expectedDate: f.end, notes: `VG-30 rate contract, ${f.label}` }));
        bitumenPos[f.key].items[supplierId] = { poId: po.poId, rate, itemId: row('SELECT id FROM po_items WHERE po_id = ?', [po.poId]).id };
      });
    };
    const bitumenUnderQc = () => row(
      "SELECT COALESCE(SUM(net_mt), 0) AS q FROM goods_receipts WHERE material = 'Bitumen' AND status = 'Confirmed' AND qc_result = ?", [QC_TAG]).q;

    let tankerRejected = false;
    function receiveTanker(day, nominal) {
      const iso = isoOf(clockMs);
      const supplierId = chance(0.7) ? 1 : 2;
      const po = bitumenPos[fortnightOf(iso).key].items[supplierId];
      const tare = whole(12050, 13300);
      const gross = tare + whole(19600, 24200);
      const netMt = (gross - tare) / 1000;
      const tank = rows("SELECT * FROM tanks WHERE category = 'bitumen' ORDER BY id")
        .map((t) => ({ t, free: tankSpace(t).free })).sort((a, b) => b.free - a.free)[0];
      if (tank.free < netMt) return; // no room: the tanker waits at the gate for another day
      const grnNo = nextGrnNo();
      const challan = `${supplierId === 1 ? 'IOC' : 'BPC'}/${whole(40000, 99999)}`;
      const grade = supplierId === 2 && chance(0.25) ? 'VG-10' : 'VG-30';
      const reject = !tankerRejected && supplierId === 2 && day >= -19 && day < -2;
      const saved = saveReceipt({
        isConfirm: true, material: 'Bitumen', supplierId,
        challanNo: challan, vehicleNo: plate(supplierId === 1 ? 'GJ-06' : 'MH-43'),
        challanQty: round2(netMt + between(-0.12, 0.15)), grossKg: gross, tareKg: tare, rate: po.rate,
        freight: Math.round(between(15500, 23500) / 100) * 100, tax: Math.round(between(900, 2400) / 10) * 10,
        grade, tempC: whole(146, 166), certName: `coa_${grade.toLowerCase().replace('-', '')}_${challan.slice(4)}.pdf`,
        tankId: tank.t.id, remarks: pick(['Seal intact, COA attached', 'Heated line ready for unloading', 'Tanker weighed in and out at gate weighbridge', 'At temperature, no water seen in tanker dip sample']),
        receivedBy: STORES, poItemId: po.itemId
      });
      if (reject) tankerRejected = true;
      const pen = whole(60, 68);
      const remarks = reject
        ? `Penetration ${whole(76, 82)} dmm (VG-30 spec 50–70): off-grade, tanker returned to supplier.`
        : `Penetration ${grade === 'VG-10' ? whole(82, 96) : pen} dmm, softening point ${whole(grade === 'VG-10' ? 41 : 47, grade === 'VG-10' ? 45 : 52)} °C, absolute viscosity ${whole(grade === 'VG-10' ? 900 : 2600, grade === 'VG-10' ? 1150 : 3300)} P: within ${grade} spec (IS 73).`;
      decideLater(clockMs, day, nominal, whole(80, 170), saved.qcRequestId, !reject, remarks, `qc_${grnNo.toLowerCase()}.pdf`);
    }

    // ----- Chemicals and polymer: a PO is raised when stock plus what is on order falls below the reorder point
    const CHEMICALS = [
      { material: 'Emulsifier', supplierId: 4, q: 4000, rop: 3200, lead: 3, rate: 185, tank: 3, grade: 'Cationic amine', pack: (q) => `${q / 200} drums × 200 kg`,
        qc: () => `Amine value ${whole(232, 246)} mg KOH/g, appearance clear amber, moisture ${between(0.2, 0.6).toFixed(1)}%: matches supplier COA.` },
      { material: 'Acid', supplierId: 5, q: 2500, rop: 1100, lead: 2, rate: 42, tank: 3, grade: 'HCl 32%', pack: (q) => `${q / 50} carboys × 50 kg`,
        qc: () => `HCl assay ${between(31.4, 32.6).toFixed(1)}% w/w, iron below 10 ppm: within spec.` },
      { material: 'Latex', supplierId: 5, q: 1200, rop: 500, lead: 3, rate: 210, tank: 3, grade: 'SBR latex', pack: (q) => `${q / 200} drums × 200 kg`,
        qc: () => `Total solids ${between(63.5, 65.5).toFixed(1)}%, pH ${between(9.8, 10.6).toFixed(1)}: within spec.` },
      { material: 'Extender oil', supplierId: 2, q: 3000, rop: 2200, lead: 3, rate: 95, tank: 3, grade: 'Aromatic', pack: (q) => `${q / 200} drums × 200 kg`,
        qc: () => `Flash point ${whole(226, 240)} °C, aromatic content ${whole(74, 81)}%: within spec.` },
      { material: 'Polymer', supplierId: 3, q: 6000, rop: 5200, lead: 4, rate: 245, tank: 4, grade: 'SBS Linear', pack: (q) => `${q / 25} bags × 25 kg on ${q / 1000} pallets`,
        qc: () => `SBS linear, styrene ${whole(29, 32)}%, MFI ${between(0.6, 1.1).toFixed(1)} g/10 min: matches supplier COA.` },
      { material: 'Stabiliser', supplierId: 4, q: 800, rop: 300, lead: 3, rate: 310, tank: 3, grade: 'Sulphur based', pack: (q) => `${q / 25} bags × 25 kg`,
        qc: () => `Sulphur ${between(98.2, 99.4).toFixed(1)}%, passes 150 µm sieve: within spec.` }
    ];
    let oilRejected = false;

    function deliverChemical(c, poItemId, rate, day, nominal) {
      const item = row('SELECT * FROM po_items WHERE id = ?', [poItemId]);
      const qty = Math.max(0, item.qty - item.received_qty);
      if (!qty) return;
      const grnNo = nextGrnNo();
      const tare = whole(6200, 9800);
      const challan = `CH-${whole(20000, 89999)}`;
      const { code } = materialInfo(c.material);
      const reject = !oilRejected && c.material === 'Extender oil' && day >= -16 && day < -3;
      const saved = saveReceipt({
        isConfirm: true, material: c.material, supplierId: c.supplierId,
        challanNo: challan, vehicleNo: plate(pick(['MH-14', 'MH-12', 'MH-46'])), challanQty: qty / 1000, grossKg: tare + qty, tareKg: tare,
        rate, freight: Math.round(between(2500, 6500) / 100) * 100, tax: 0, grade: c.grade, tempC: whole(26, 34),
        certName: `coa_${code.toLowerCase()}_${challan.slice(3)}.pdf`, tankId: c.tank, remarks: `${c.pack(qty)} received for ${c.tank === 3 ? 'chemical' : 'polymer'} store`,
        receivedBy: STORES, poItemId
      });
      if (reject) {
        oilRejected = true;
        // The supplier replaces a rejected lot against the same PO line.
        schedule(at(day + 2, hm(11, whole(0, 50))), retrying(() => deliverChemical(c, poItemId, rate, day + 2, hm(11)), 3, 240));
      }
      const remarks = reject ? `Flash point ${whole(192, 204)} °C (min 220 °C): lot rejected and returned to supplier.` : c.qc();
      decideLater(clockMs, day, nominal, whole(110, 230), saved.qcRequestId, !reject, remarks, `qc_${grnNo.toLowerCase()}.pdf`);
    }

    function reorderChemicals(day) {
      CHEMICALS.forEach((c) => {
        if (availableStock(c.material) + onOrderQty(c.material) >= c.rop) return;
        // The first order is for opening stock, already delivered on the first day.
        const lead = day === FIRST_DAY ? 0 : c.lead;
        const rate = Math.round(c.rate * between(0.99, 1.025) * 2) / 2;
        const raisedAt = day === FIRST_DAY ? at(day - c.lead, hm(11)) : at(day, hm(9, whole(0, 50)));
        const [po] = withClock(raisedAt, () => createPurchaseOrders([{ material: c.material, qty: c.q, rate, supplierId: c.supplierId }], {
          source: chance(0.5) ? 'BOM plan' : 'Manual', expectedDate: isoOf(at(day + lead, 0)),
          notes: chance(0.5) ? `Reorder: ${c.material.toLowerCase()} below reorder level` : `Raised from BOM plan for next week's ${c.tank === 4 ? 'PMB' : 'emulsion'} runs`
        }));
        const itemId = row('SELECT id FROM po_items WHERE po_id = ?', [po.poId]).id;
        const arrives = day + lead + (lead && chance(0.12) ? 1 : 0); // now and then a day late
        const nominal = hm(10, 0) + whole(0, 330);
        schedule(at(arrives, nominal), retrying(() => deliverChemical(c, itemId, rate, arrives, nominal), 3, 240));
      });
    }

    // ----- Production
    const RECIPES = {
      RS: { line: 'Line 1', per: { Water: 571, Emulsifier: 28.6, Acid: 11.9 }, ph: [2.2, 2.5], label: 'RS-1' },
      SS: { line: 'Line 1', per: { Water: 633, Emulsifier: 20, Acid: 8.3 }, ph: [2.0, 2.4], label: 'SS-1' },
      MS: { line: 'Line 1', per: { Water: 508, Emulsifier: 21.5, Acid: 9.2, Latex: 15.4 }, ph: [2.4, 2.8], label: 'MS' },
      'PMB 40': { line: 'Line 2', per: { Polymer: 47.9, 'Extender oil': 16, Stabiliser: 2.66 }, sp: [62, 68], er: [74, 82], pen: [36, 44] },
      'PMB 70': { line: 'Line 2', per: { Polymer: 33.5, 'Extender oil': 15.7, Stabiliser: 2.1 }, sp: [57, 63], er: [66, 75], pen: [58, 72] },
      'PMB 120': { line: 'Line 2', per: { Polymer: 25, 'Extender oil': 12, Stabiliser: 1.6 }, sp: [52, 56], er: [55, 62], pen: [98, 120] }
    };
    // Batches that fail QC: [day, line, shift].
    const FAILS = {
      [`${PROD_FROM + 6}|Line 1|2`]: { grade: 'MS', remark: 'Sieve residue 0.14% (max 0.10%): batch held for re-milling.' },
      '-24|Line 2|1': { grade: 'PMB 40', remark: 'Elastic recovery 61% (min 70%): polymer not fully dispersed, sent back for re-milling.' },
      '-13|Line 1|1': { grade: 'RS', remark: 'Residue on evaporation 57.4% (min 60%): soap phase ratio high, batch to be reworked.' },
      '-6|Line 2|2': { grade: 'PMB 70', remark: 'Softening point 51 °C (min 55 °C): batch diverted for re-blending.' },
      '-2|Line 1|2': { grade: 'SS', remark: 'Particle charge test negative on 2 of 3 samples: emulsifier dosing off, batch to be reworked.' }
    };
    const BATCH_REMARKS = {
      'Line 1': ['Smooth run', 'Mill gap set to 0.4 mm', 'Soap solution pH re-checked before milling', 'Bitumen line flushed before start', 'Steady run, no stoppages'],
      'Line 2': ['Smooth run', 'Polymer swelled 40 min before milling', 'Mill outlet held at 182 °C', 'Stabiliser added after milling', 'Steady run, no stoppages']
    };
    // Submitted (line, shift) → nominal submit time; the shift-2 Line 1 batch today is still running.
    const SHIFTS = { 'Line 1': [hm(9, 20), hm(17, 20)], 'Line 2': [hm(10, 35), hm(16, 5)] };

    function runBatch(day, line, shift, nominal, { draft = false } = {}) {
      const fail = FAILS[`${day}|${line}|${shift}`];
      const grade = fail ? fail.grade : line === 'Line 1'
        ? weighted([['RS', 55], ['SS', 25], ['MS', 20]])
        : weighted([['PMB 70', 55], ['PMB 40', 37], ['PMB 120', 8]]);
      const recipe = RECIPES[grade];
      const bitTank = rows("SELECT * FROM tanks WHERE category = 'bitumen' ORDER BY current_mt DESC, id")[0];
      const bitQty = round2(line === 'Line 1' ? between(11.6, 13.2) : between(11.0, 12.6));
      const bitLot = oldestLot('Bitumen', bitTank.id);
      const items = Object.entries(recipe.per).map(([material, perMt]) => {
        const isWater = material === 'Water';
        const step = isWater ? 50 : perMt * bitQty > 200 ? 5 : 1;
        const qty = Math.round((perMt * bitQty * between(0.97, 1.03)) / step) * step;
        const lot = isWater ? { lot_no: '—', landed_rate: materialInfo('Water').defaultRate } : oldestLot(material);
        const rate = lot.landed_rate || materialInfo(material).defaultRate;
        return { material, lotNo: lot.lot_no, qty, unit: isWater ? 'L' : 'kg', rate, cost: round2(qty * rate) };
      });
      const inputKg = bitQty * 1000 + items.reduce((s, it) => s + it.qty, 0);
      const targetYield = fail ? between(95.6, 96.9) : line === 'Line 1' ? between(97.8, 99.3) : between(98.6, 99.6);
      const finished = draft ? 0 : round2((inputKg * targetYield) / 100000);
      const duration = line === 'Line 1' ? whole(165, 200) : whole(195, 230);
      const bitumenCost = round2(bitQty * bitLot.landed_rate);
      const totalCost = round2(bitumenCost + items.reduce((s, it) => s + it.cost, 0));
      const isL1 = line === 'Line 1';
      const result = saveBatch({
        isSubmit: !draft, line, grade, outputTankId: isL1 ? 5 : 6, bitumenTankId: bitTank.id,
        bitumenQty: bitQty, bitumenTemp: isL1 ? whole(135, 145) : whole(170, 180),
        soapPh: isL1 ? round2(between(recipe.ph[0], recipe.ph[1])) : 0, blendTemp: isL1 ? 0 : whole(178, 186),
        mixTime: isL1 ? 0 : whole(85, 110), finishedQty: finished,
        startTime: timeOf(later(clockMs, -(duration + 5))), endTime: draft ? '' : timeOf(later(clockMs, -5)),
        totalCost, costPerMt: finished > 0 ? round2(totalCost / finished) : 0,
        operatorName: OPERATORS[line][shift - 1],
        remarks: draft ? 'Milling in progress on the afternoon shift' : pick(BATCH_REMARKS[line]),
        bitumenLotNo: bitLot.lot_no, bitumenRate: bitLot.landed_rate, bitumenCost, items
      });
      if (draft) return;
      const { batchNo } = result;
      const remarks = fail ? fail.remark : isL1
        ? `Residue ${between(60.5, 64.5).toFixed(1)}%, Saybolt viscosity ${whole(22, 48)} s, sieve ${between(0.01, 0.05).toFixed(2)}%: within IS 8887 ${recipe.label} limits.`
        : `Softening point ${whole(recipe.sp[0], recipe.sp[1])} °C, elastic recovery ${whole(recipe.er[0], recipe.er[1])}%, penetration ${whole(recipe.pen[0], recipe.pen[1])} dmm: within IS 15462 ${grade} limits.`;
      decideLater(clockMs, day, nominal, isL1 ? whole(100, 160) : whole(130, 200), result.qcRequestId, !fail, remarks, `qc_${batchNo.toLowerCase()}.pdf`);
    }

    // ----- Sales: orders are called off tanker by tanker; each load goes out on a challan and is invoiced
    const products = {};
    rows('SELECT * FROM products').forEach((p) => { products[p.id] = p; });
    const customers = {};
    rows('SELECT * FROM customers').forEach((c) => { customers[c.id] = c; });
    const EMULSION_BUYERS = [[1, 30], [3, 15], [5, 20], [6, 20], [7, 15]];
    const PMB_BUYERS = [[2, 35], [4, 25], [8, 25], [1, 15]];
    const GRADES_BOUGHT = {
      finished_emulsion: { 1: [[1, 70], [3, 20], [2, 10]], 3: [[3, 55], [1, 45]], 5: [[2, 50], [1, 50]], 6: [[1, 60], [3, 40]], 7: [[1, 60], [2, 40]] },
      finished_pmb: { 1: [[5, 100]], 2: [[5, 80], [6, 20]], 4: [[4, 70], [5, 30]], 8: [[4, 55], [5, 45]] }
    };
    const RATE_FACTOR = { 1: 1, 2: 0.99, 3: 1, 4: 1, 5: 1.005, 6: 0.995, 7: 1.01, 8: 0.99 };
    const PLATES = { 1: 'MH-12', 2: 'GJ-01', 3: 'MH-08', 4: 'MP-09', 5: 'MH-09', 6: 'MH-40', 7: 'GA-08', 8: 'MP-04' };
    const PROJECTS = {
      1: ['Pune ring road package 4', 'Pune–Satara NH-48 widening'], 2: ['Ahmedabad–Vadodara expressway overlay', 'SG Highway resurfacing'],
      3: ['Mumbai–Goa NH-66, Ratnagiri stretch'], 4: ['Indore bypass resurfacing', 'Ujjain road package 3'], 5: ['Kolhapur ring road package 2'],
      6: ['Nagpur outer ring road, phase 1', 'Wardha road widening'], 7: ['Margao–Panaji highway tack coat'], 8: ['Bhopal–Jabalpur NH-45 wearing course']
    };
    // Days from invoice to payment: [from, to, share paid at first (1 = in full)].
    const PAYS = { 1: [24, 33, 1], 2: [20, 29, 1], 3: [47, 58, 1], 4: [29, 36, 0.5], 5: [12, 19, 1], 6: [27, 36, 1], 7: [18, 26, 1], 8: [38, 47, 1] };
    const utrs = {};

    function schedulePayment(invoiceId, customerId, invoiceDay) {
      const [from, to, share] = PAYS[customerId];
      const firstPart = share < 1 ? share : chance(0.12) ? 0.5 : 1;
      const payOn = (day, part) => schedule(at(day, hm(13, whole(0, 200))), () => {
        const inv = row('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
        if (!inv || !['Unpaid', 'Partially paid'].includes(inv.status)) return;
        const balance = round2(inv.total - inv.amount_paid);
        const amount = part < 1 ? Math.min(balance, Math.round((inv.total * part) / 1000) * 1000) : balance;
        // One bank transfer can settle several invoices of the same customer on the same day.
        const key = `${customerId}|${day}`;
        utrs[key] = utrs[key] || `UTR${whole(100000000, 999999999)}${customerId}`;
        recordPayment({ invoiceId, amount, mode: amount >= 200000 ? 'RTGS' : 'NEFT', reference: utrs[key], date: isoOf(clockMs) });
        if (part < 1) payOn(day + whole(18, 28), 1);
      });
      payOn(invoiceDay + whole(from, to), firstPart);
    }

    function openOrderFor(customerId, productId) {
      const order = rows("SELECT * FROM sales_orders WHERE customer_id = ? AND status IN ('Confirmed', 'Partially invoiced') ORDER BY id", [customerId])
        .find((o) => soRemaining(o.id).some((r) => r.productId === productId && r.remaining >= 4));
      if (!order) return null;
      const line = soRemaining(order.id).find((r) => r.productId === productId);
      return { soId: order.id, remaining: line.remaining, rate: line.rate };
    }

    function dispatchLoad(day, category, inTransitOnly) {
      const tank = row('SELECT * FROM tanks WHERE category = ? ORDER BY current_mt DESC LIMIT 1', [category]);
      const isEmulsion = category === 'finished_emulsion';
      const load = isEmulsion ? pick([16, 17, 18, 18, 19, 20]) : pick([10, 12, 12, 14, 15]);
      if (tank.current_mt - load < (isEmulsion ? 22 : 14)) return; // keep a working buffer in the tank
      const customerId = weighted(isEmulsion ? EMULSION_BUYERS : PMB_BUYERS);
      const productId = weighted(GRADES_BOUGHT[category][customerId]);
      let order = openOrderFor(customerId, productId);
      if (!order) {
        const orderDay = day - whole(0, 3);
        const rate = Math.round((products[productId].rate * RATE_FACTOR[customerId]) / 100) * 100;
        const orderedAt = Math.min(clockMs - 60 * MIN_MS, at(orderDay, hm(10, whole(0, 90))));
        withClock(orderedAt, () => saveSalesOrder({
          customerId, orderDate: isoOf(orderedAt), expectedDate: addDays(isoOf(orderedAt), 7), status: 'Confirmed',
          items: [{ productId, qty: load * pick([2, 3, 3, 4]), rate }], notes: pick(PROJECTS[customerId]), createdBy: SALES
        }));
        order = openOrderFor(customerId, productId);
      }
      // The last tanker on an order takes whatever is left, so orders close instead of leaving a few MT open.
      const qty = order.remaining <= load + 4 ? order.remaining : load;
      if (tank.current_mt < qty) return;
      const vehicleNo = plate(PLATES[customerId]);
      const dc = saveChallan({
        customerId, soId: order.soId, dcDate: isoOf(clockMs), vehicleNo, driver: pick(DRIVERS), dispatch: true,
        items: [{ productId, qty, rate: order.rate }], notes: inTransitOnly ? 'Invoice to follow on delivery' : ''
      });
      if (inTransitOnly) return;
      schedule(later(clockMs, whole(20, 35)), () => {
        const invoiceDate = isoOf(clockMs);
        const inv = createInvoice({
          customerId, dcId: dc.dcId, invoiceDate, dueDate: addDays(invoiceDate, customers[customerId].terms_days), items: [], issue: true, vehicleNo
        });
        schedulePayment(inv.invoiceId, customerId, day);
      });
    }

    // ----- One day at the plant
    const EMULSION_SLOTS = [hm(7, 30), hm(10, 45), hm(13, 30), hm(16), hm(19, 30)];
    const PMB_SLOTS = [hm(9, 15), hm(12, 15), hm(15, 15), hm(18, 45)];
    const jitter = (m, spread = 15) => m + whole(-spread, spread);

    function planDay(day) {
      const iso = isoOf(at(day, 0));
      if (fortnightOf(iso).start === iso || day === FIRST_DAY) openBitumenPos(iso, clockMs);
      reorderChemicals(day);

      let plannedBitumen = 0;
      if (day >= PROD_FROM) {
        [['Line 1', 1], ['Line 1', 2], ['Line 2', 1], ['Line 2', 2]].forEach(([line, shift]) => {
          if (line === 'Line 2' && day === -17) return; // Line 2 down for colloid mill maintenance
          if (line === 'Line 1' && shift === 2 && day === -9) return; // pump seal replaced, second shift stopped
          const draft = day === 0 && line === 'Line 1' && shift === 2;
          const nominal = draft ? hm(14, 40) : jitter(SHIFTS[line][shift - 1]);
          plannedBitumen += 12.3;
          schedule(at(day, nominal), retrying(() => runBatch(day, line, shift, nominal, { draft }), 3, 45));
        });
      }

      // Tankers to bring bitumen stock back to about 130 MT by the end of the day.
      let tankers = Math.round((130 - (availableStock('Bitumen') + bitumenUnderQc() - plannedBitumen)) / 21.5);
      tankers = Math.max(day === 0 ? 2 : 0, Math.min(4, tankers));
      [hm(8, 30), hm(16, 30), hm(11, 45), hm(14, 15)].slice(0, tankers).forEach((m) => {
        const nominal = day === 0 ? m : jitter(m, 25);
        schedule(at(day, nominal), () => receiveTanker(day, nominal));
      });

      if (day >= SALES_FROM) {
        const lastToday = (slots) => slots.filter((m) => day !== 0 || m <= hm(16, 45));
        const emulsionSlots = lastToday(EMULSION_SLOTS);
        emulsionSlots.forEach((m, i) => schedule(at(day, jitter(m)),
          () => dispatchLoad(day, 'finished_emulsion', day === 0 && i === emulsionSlots.length - 1)));
        lastToday(PMB_SLOTS).forEach((m) => schedule(at(day, jitter(m)), () => dispatchLoad(day, 'finished_pmb', false)));
      }
    }

    for (let day = FIRST_DAY; day <= 0; day += 1) schedule(at(day, hm(4)), () => planDay(day));

    // ----- Subscriptions, quotes, open orders and a sales return
    const subscription = (day, payload, billDays, pausedOn) => schedule(at(day, hm(9)), () => {
      const { subscriptionId } = saveSubscription({ ...payload, startDate: isoOf(clockMs) });
      billDays.forEach((billDay) => schedule(at(billDay, hm(9, 30)), () => {
        const inv = generateSubscriptionInvoice(subscriptionId);
        run('UPDATE invoices SET vehicle_no = ? WHERE id = ?', [plate(PLATES[payload.customerId]), inv.invoiceId]);
        schedule(later(clockMs, 30), retrying(() => {
          issueInvoice(inv.invoiceId);
          schedulePayment(inv.invoiceId, payload.customerId, billDay);
        }, 6, 120));
      }));
      if (pausedOn) schedule(at(pausedOn, hm(12)), () => setSubscriptionStatus(subscriptionId, 'Paused'));
    });
    subscription(-40, { customerId: 5, productId: 5, qty: 15, rate: 61500, frequency: 'Quarterly',
      notes: 'Ring road PMB call-off; paused while the site waits for land handover' }, [-40], -10);
    subscription(-26, { customerId: 1, productId: 1, qty: 20, rate: 38000, frequency: 'Monthly', notes: 'Annual RS-1 contract, 20 MT a month' }, [-26]);
    subscription(-21, { customerId: 3, productId: 2, qty: 8, rate: 39500, frequency: 'Weekly', notes: 'Patching crew, weekly top-up' }, [-21, -14, -7]);

    const quote = (day, minutes, payload, then = []) => schedule(at(day, minutes), () => {
      const { quoteId } = saveQuote({ ...payload, quoteDate: isoOf(clockMs), expiryDate: addDays(isoOf(clockMs), 15) });
      then.forEach(([thenDay, thenMinutes, action]) => schedule(at(thenDay, thenMinutes), () => action(quoteId)));
    });
    quote(-36, hm(11), { customerId: 3, status: 'Sent', items: [{ productId: 3, qty: 30, rate: 39200 }], notes: 'NH-66 shoulder sealing' }, [
      [-30, hm(15), (id) => {
        setQuoteStatus(id, 'Declined');
        run('UPDATE quotes SET notes = ? WHERE id = ?', ['NH-66 shoulder sealing; lost on price to a local supplier', id]);
      }]]);
    quote(-25, hm(12), { customerId: 7, status: 'Sent', items: [{ productId: 2, qty: 10, rate: 39800 }], notes: 'Panaji city roads tack coat' });
    quote(-22, hm(11, 30), { customerId: 8, status: 'Sent', items: [{ productId: 4, qty: 40, rate: 63200 }], notes: 'Bhopal–Jabalpur NH-45, 40 MT PMB 40' }, [
      [-20, hm(15), (id) => setQuoteStatus(id, 'Accepted')],
      [-19, hm(10), (id) => convertQuoteToOrder(id, SALES)]]);
    quote(-4, hm(16), { customerId: 1, status: 'Sent', items: [{ productId: 5, qty: 30, rate: 62000 }], notes: 'Pune bypass resurfacing, phase 2' });
    quote(-2, hm(11), { customerId: 2, status: 'Sent', items: [{ productId: 1, qty: 25, rate: 38200 }], notes: 'Volume rate for 25 MT' }, [
      [-1, hm(16, 30), (id) => setQuoteStatus(id, 'Accepted')]]);
    quote(0, hm(12, 30), { customerId: 4, status: 'Draft', items: [{ productId: 4, qty: 12, rate: 64000 }, { productId: 6, qty: 8, rate: 60500 }], notes: '' });

    schedule(at(-1, hm(15)), () => saveSalesOrder({
      customerId: 3, orderDate: isoOf(clockMs), expectedDate: addDays(isoOf(clockMs), 4), status: 'Confirmed', createdBy: SALES,
      items: [{ productId: 1, qty: 20, rate: 38500 }, { productId: 3, qty: 6, rate: 37800 }], notes: 'Two tankers, staggered delivery'
    }));
    schedule(at(0, hm(11)), () => saveSalesOrder({
      customerId: 4, orderDate: isoOf(clockMs), expectedDate: addDays(isoOf(clockMs), 6), status: 'Draft', createdBy: SALES,
      items: [{ productId: 5, qty: 10, rate: 62000 }], notes: 'Awaiting customer PO copy'
    }));
    schedule(at(-8, hm(16)), () => {
      const inv = row(
        `SELECT i.id FROM invoices i JOIN invoice_items it ON it.invoice_id = i.id
          WHERE i.customer_id = 1 AND it.product_id = 1 AND i.status != 'Draft' AND i.invoice_date BETWEEN ? AND ? ORDER BY i.id DESC LIMIT 1`,
        [isoOf(at(-14, 0)), isoOf(at(-9, 0))]);
      if (inv) {
        createSalesReturn({ invoiceId: inv.id, date: isoOf(clockMs), reason: 'Part load rejected at site: breaking time out of spec', restock: false, items: [{ productId: 1, qty: 1.2 }] });
      }
    });

    // ----- Run the history
    while (queue.length) {
      let next = 0;
      for (let i = 1; i < queue.length; i += 1) {
        const a = queue[i];
        const b = queue[next];
        if (a.t < b.t || (a.t === b.t && a.order < b.order)) next = i;
      }
      const event = queue.splice(next, 1)[0];
      clockMs = event.t;
      try {
        event.fn();
      } catch (err) {
        skipped += 1;
      }
    }
    clockMs = null;

    // Bitumen rate contracts: past fortnights are closed at what was delivered; the current one is
    // sized for the rest of the fortnight.
    Object.values(bitumenPos).forEach(({ f, items }) => {
      Object.entries(items).forEach(([supplierId, it]) => {
        const item = row('SELECT * FROM po_items WHERE id = ?', [it.itemId]);
        const daysLeft = Math.max(0, (Date.parse(`${f.end}T00:00:00Z`) - todayStart) / DAY_MS);
        const qty = f.end < todayIso
          ? Math.max(5, Math.round(item.received_qty / 5) * 5)
          : Math.round((item.received_qty + daysLeft * 48 * (supplierId === '1' ? 0.7 : 0.3)) / 10) * 10;
        run('UPDATE po_items SET qty = ?, amount = ? WHERE id = ?', [qty, round2(qty * item.rate), item.id]);
        run('UPDATE purchase_orders SET total = (SELECT COALESCE(SUM(amount), 0) FROM po_items WHERE po_id = ?) WHERE id = ?', [it.poId, it.poId]);
        if (f.end < todayIso && item.received_qty <= 0) run("UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?", [it.poId]);
        else refreshPoStatus(it.poId);
      });
    });
    return skipped;
  }

  function seedDemo() {
    seeding = true;
    try {
      seedMasters();
      setStat('seed_skipped', simulatePlant());
    } finally {
      seeding = false;
      clockMs = null;
    }
    setStat('seed_date', dayNumber(dateOffset(0)));
    setStat('user_changes', 0);
  }

  const ALL_TABLES = [
    'qc_requests', 'dashboards', 'subscriptions', 'credit_notes', 'sr_items', 'sales_returns', 'dc_items', 'delivery_challans',
    'quote_items', 'quotes', 'payments', 'invoice_items', 'invoices', 'so_items', 'sales_orders', 'customers', 'po_items',
    'purchase_orders', 'bom_components', 'boms', 'products', 'batch_materials', 'production_batches', 'goods_receipts',
    'raw_material_lots', 'suppliers', 'tanks', 'daily_metrics', 'summary_stats'
  ];

  function rebuildDemo() {
    database.exec(ALL_TABLES.map((t) => `DROP TABLE IF EXISTS ${t};`).join('\n'));
    createSchema();
    seedDemo();
  }

  // ---------- Purchases: purchase orders ----------

  function refreshPoStatus(poId) {
    const items = rows('SELECT qty, received_qty FROM po_items WHERE po_id = ?', [poId]);
    const allIn = items.every((it) => it.received_qty >= it.qty * 0.98);
    const anyIn = items.some((it) => it.received_qty > 0);
    run('UPDATE purchase_orders SET status = ? WHERE id = ?', [allIn ? 'Received' : anyIn ? 'Partially received' : 'Open', poId]);
  }

  const UNDER_QC_SQL = `(SELECT COALESCE(SUM(CASE WHEN g.material = 'Bitumen' THEN g.net_mt ELSE g.net_mt * 1000 END), 0)
                 FROM goods_receipts g WHERE g.po_item_id = i.id AND g.status = 'Confirmed' AND g.qc_result = 'Under QC') AS under_qc_qty`;

  function getPurchaseOrders() {
    const orders = rows(
      `SELECT p.*, s.name AS supplier_name, s.code AS supplier_code
         FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id
        ORDER BY p.id DESC`
    );
    return orders.map((po) => {
      const items = rows(`SELECT i.*, ${UNDER_QC_SQL} FROM po_items i WHERE i.po_id = ? ORDER BY i.id`, [po.id])
        .map((it) => ({ ...it, pending_qty: poPending(it) }));
      const open = ['Open', 'Partially received'].includes(po.status);
      // Value of what is still to come, for the "on order" totals.
      return { ...po, items, open_value: open ? round2(items.reduce((s, it) => s + it.pending_qty * it.rate, 0)) : 0 };
    });
  }

  function getOpenPoItems() {
    return rows(
      `SELECT i.*, p.po_no, p.supplier_id, p.expected_date, s.name AS supplier_name, ${UNDER_QC_SQL}
         FROM po_items i JOIN purchase_orders p ON p.id = i.po_id LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.status IN ('Open', 'Partially received') AND i.received_qty < i.qty * 0.98
        ORDER BY p.expected_date ASC, i.id ASC`
    );
  }

  // ---------- Bill of materials & raw material purchase planning ----------

  function getBoms() {
    return rows(
      `SELECT b.*, p.name AS product_name, p.grade, p.line, p.code AS product_code
         FROM boms b LEFT JOIN products p ON p.id = b.product_id
        WHERE b.status = 'Active' ORDER BY b.id`
    ).map((bom) => {
      const components = rows('SELECT * FROM bom_components WHERE bom_id = ? ORDER BY id', [bom.id])
        .map((c) => ({ ...c, rate: latestRate(c.material) }));
      const materialCost = components.reduce((s, c) => s + c.qty * (1 + c.scrap_pct / 100) * c.rate, 0);
      return { ...bom, components, materialCost, costPerMt: bom.output_qty > 0 ? materialCost / bom.output_qty : 0 };
    });
  }

  function validateBom(payload) {
    if (!String(payload.name || '').trim()) throw new Error('Name is required.');
    if (!row('SELECT id FROM products WHERE id = ?', [Number(payload.productId)])) throw new Error('Select an item to produce.');
    if (!(Number(payload.outputQty) > 0)) throw new Error('Quantity must be greater than zero.');
    const components = payload.components || [];
    if (!components.some((c) => c.material)) throw new Error('Add at least one component with a quantity.');
    const seen = new Set();
    components.forEach((c, i) => {
      if (!c.material) throw new Error(`Choose the material on component line ${i + 1}, or remove the line.`);
      if (!(Number(c.qty) > 0)) throw new Error(`Enter a quantity above 0 for ${c.material}, or remove the line.`);
      const key = c.material.toLowerCase();
      if (seen.has(key)) throw new Error(`${c.material} is listed twice. Combine it into one component line.`);
      seen.add(key);
      if (Number(c.scrapPct) < 0 || Number(c.scrapPct) > 50) throw new Error('Scrap percentage must be between 0 and 50.');
    });
    return components;
  }

  function saveBom(payload) {
    return transaction(() => {
      const components = validateBom(payload);
      if (payload.id) {
        const existing = row('SELECT id FROM boms WHERE id = ?', [Number(payload.id)]);
        if (!existing) throw new Error('This bill of materials no longer exists.');
        run('UPDATE boms SET name=?, product_id=?, output_qty=?, description=? WHERE id=?',
          [payload.name.trim(), Number(payload.productId), Number(payload.outputQty), payload.description || '', Number(payload.id)]);
        run('DELETE FROM bom_components WHERE bom_id = ?', [Number(payload.id)]);
        insertBomComponents(Number(payload.id), components);
        return { bomId: Number(payload.id) };
      }
      const bomNo = payload.bomNo && !row('SELECT id FROM boms WHERE bom_no = ?', [payload.bomNo])
        ? payload.bomNo
        : nextDocNo('boms', 'bom_no', 'BOM-', 0, 5);
      return { bomId: insertBom({ ...payload, name: payload.name.trim(), bomNo, components }), bomNo };
    });
  }

  function planRequirements(planLines) {
    const totals = {};
    (planLines || []).forEach((line) => {
      const qty = Number(line.qty) || 0;
      if (qty <= 0) return;
      const bom = row('SELECT * FROM boms WHERE id = ?', [Number(line.bomId)]);
      if (!bom) return;
      const factor = qty / bom.output_qty;
      rows('SELECT * FROM bom_components WHERE bom_id = ?', [bom.id]).forEach((c) => {
        const key = c.material;
        totals[key] = totals[key] || { material: c.material, unit: c.unit, required: 0 };
        totals[key].required += c.qty * factor * (1 + c.scrap_pct / 100);
      });
    });
    return MATERIALS.filter((m) => totals[m.name]).map((m) => {
      const t = totals[m.name];
      const required = round2(t.required);
      if (!m.purchasable) {
        return { ...t, required, purchasable: false, available: null, onOrder: 0, underQc: 0, shortfall: 0, rate: m.defaultRate, estCost: 0, supplierId: null };
      }
      const available = round2(availableStock(m.name));
      const onOrder = round2(onOrderQty(m.name));
      const underQc = round2(underQcSpotQty(m.name));
      const shortfall = round2(Math.max(0, required - available - onOrder - underQc));
      const rate = latestPurchaseRate(m.name);
      return { ...t, required, purchasable: true, available, onOrder, underQc, shortfall, rate, estCost: round2(shortfall * rate), supplierId: m.supplierId };
    });
  }

  function createPurchaseOrders(lines, meta = {}) {
    return transaction(() => {
      const bySupplier = {};
      (lines || []).filter((l) => Number(l.qty) !== 0).forEach((l) => {
        const sid = Number(l.supplierId);
        bySupplier[sid] = bySupplier[sid] || [];
        bySupplier[sid].push(l);
      });
      const created = Object.entries(bySupplier).map(([supplierId, items]) =>
        insertPurchaseOrder({ supplierId, items, expectedDate: meta.expectedDate, notes: meta.notes, source: meta.source || 'Manual' }));
      if (!created.length) throw new Error('There is nothing to order: every line has a zero quantity.');
      return created;
    });
  }

  function cancelPurchaseOrder(id) {
    return transaction(() => {
      const po = row('SELECT * FROM purchase_orders WHERE id = ?', [Number(id)]);
      if (!po) throw new Error('Purchase order not found.');
      if (po.status !== 'Open') throw new Error('Only open purchase orders with nothing received can be cancelled.');
      const underQc = row(
        `SELECT COUNT(*) AS c FROM goods_receipts g JOIN po_items i ON i.id = g.po_item_id
          WHERE i.po_id = ? AND g.status = 'Confirmed' AND g.qc_result = ?`,
        [po.id, QC_TAG]
      ).c;
      if (underQc) throw new Error(`${po.po_no} has ${underQc} receipt${underQc > 1 ? 's' : ''} under QC. Wait for QC to approve or reject before cancelling.`);
      run("UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?", [po.id]);
      return { ok: true };
    });
  }

  // ---------- Sales: customers, sales orders, invoices, payments ----------

  function invoiceDisplayStatus(inv, today = dateOffset(0)) {
    if ((inv.status === 'Unpaid' || inv.status === 'Partially paid') && inv.due_date < today) return 'Overdue';
    return inv.status;
  }

  function getSalesContext() {
    const today = dateOffset(0);
    const customers = rows('SELECT * FROM customers ORDER BY name');
    const products = rows('SELECT * FROM products ORDER BY id');
    const tanks = rows("SELECT * FROM tanks WHERE category IN ('finished_emulsion','finished_pmb')");
    const finishedStock = {};
    tanks.forEach((t) => { finishedStock[t.category] = (finishedStock[t.category] || 0) + t.current_mt; });

    const orders = rows(
      `SELECT o.*, c.name AS customer_name, c.state AS customer_state FROM sales_orders o
         LEFT JOIN customers c ON c.id = o.customer_id ORDER BY o.id DESC`
    ).map((o) => ({
      ...o,
      items: rows('SELECT i.*, p.name AS product_name, p.grade, p.code FROM so_items i LEFT JOIN products p ON p.id = i.product_id WHERE so_id = ?', [o.id]),
      remaining: soRemaining(o.id)
    })).map((o) => ({
      ...o,
      // Value not billed yet, incl. GST, for the "to invoice" totals.
      to_invoice: ['Confirmed', 'Partially invoiced'].includes(o.status)
        ? computeTotals(o.remaining.map((r) => ({ qty: Math.max(0, r.ordered - r.invoiced), rate: r.rate })), o.customer_state).total : 0
    }));

    const invoices = rows(
      `SELECT i.*, c.name AS customer_name, c.state AS customer_state, o.so_no FROM invoices i
         LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN sales_orders o ON o.id = i.so_id
        ORDER BY i.id DESC`
    ).map((inv) => ({
      ...inv,
      balance: round2(inv.total - inv.amount_paid),
      display_status: invoiceDisplayStatus(inv, today),
      qty_mt: row('SELECT COALESCE(SUM(qty), 0) AS q FROM invoice_items WHERE invoice_id = ?', [inv.id]).q
    }));

    const outstanding = {};
    invoices.forEach((inv) => {
      if (inv.status === 'Draft') return;
      outstanding[inv.customer_id] = (outstanding[inv.customer_id] || 0) + inv.balance;
    });

    return {
      today,
      companyState: COMPANY_STATE,
      customers: customers.map((c) => ({
        ...c,
        outstanding: round2(outstanding[c.id] || 0),
        invoiceCount: invoices.filter((inv) => inv.customer_id === c.id && inv.status !== 'Draft').length
      })),
      products,
      finishedStock,
      orders,
      invoices,
      summary: salesSummary(),
      nextSoNo: nextDocNo('sales_orders', 'so_no', yearly('SO'), 43),
      nextInvoiceNo: nextDocNo('invoices', 'invoice_no', yearly('INV'), 117),
      nextQuoteNo: nextDocNo('quotes', 'quote_no', yearly('QT'), 16),
      nextDcNo: nextDocNo('delivery_challans', 'dc_no', yearly('DC'), 50),
      quotes: getQuotes(today),
      challans: getChallans(),
      returns: getSalesReturns(),
      creditNotes: getCreditNotes(),
      payments: getPayments(),
      subscriptions: getSubscriptions(),
      nextSubNo: nextDocNo('subscriptions', 'sub_no', 'SUB-', 0, 5)
    };
  }

  // ---------- Subscriptions: a fixed quantity billed on a repeating schedule ----------

  const SUB_FREQUENCIES = { Weekly: { days: 7 }, Monthly: { months: 1 }, Quarterly: { months: 3 } };

  // billDay is the day of the month of the first bill, so a contract from the 31st goes 28 Feb, 31 Mar, 30 Apr.
  function advanceDate(iso, frequency, billDay) {
    const f = SUB_FREQUENCIES[frequency];
    const [y, m, d] = iso.split('-').map(Number);
    if (f.days) {
      const dt = new Date(Date.UTC(y, m - 1, d + f.days));
      return dt.toISOString().slice(0, 10);
    }
    // Keep the billing day, clamped to the last day of a shorter month.
    const target = new Date(Date.UTC(y, m - 1 + f.months, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(billDay || d, last));
    return target.toISOString().slice(0, 10);
  }

  function getSubscriptions() {
    return rows(
      `SELECT s.*, c.name AS customer_name, c.state AS customer_state, p.grade, p.name AS product_name
         FROM subscriptions s LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN products p ON p.id = s.product_id
        ORDER BY s.id DESC`
    ).map((s) => {
      const totals = computeTotals([{ qty: s.qty, rate: s.rate }], s.customer_state);
      return {
        ...s,
        amount: totals.total,
        last_invoice: row('SELECT invoice_no, invoice_date FROM invoices WHERE subscription_id = ? ORDER BY id DESC LIMIT 1', [s.id]) || null
      };
    });
  }

  function saveSubscription(payload) {
    return transaction(() => {
      const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
      if (!customer) throw new Error('Select a customer for this subscription.');
      if (!row('SELECT id FROM products WHERE id = ?', [Number(payload.productId)])) throw new Error('Select a product.');
      const qty = Number(payload.qty);
      const rate = Number(payload.rate);
      if (!(qty > 0)) throw new Error('Quantity per billing must be more than 0 MT.');
      if (!(rate > 0)) throw new Error('Rate must be more than ₹ 0.');
      if (!SUB_FREQUENCIES[payload.frequency]) throw new Error('Choose how often to bill: weekly, monthly or quarterly.');
      checkDate(payload.startDate, 'start date');
      if (payload.endDate) checkDate(payload.endDate, 'end date');
      if (payload.endDate && payload.endDate < payload.startDate) throw new Error('End date cannot be before the start date.');
      const subNo = nextDocNo('subscriptions', 'sub_no', 'SUB-', 0, 5);
      run(`INSERT INTO subscriptions (sub_no, customer_id, product_id, qty, rate, frequency, start_date, next_date, end_date, status, notes, created_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [subNo, customer.id, Number(payload.productId), qty, rate, payload.frequency, payload.startDate, payload.startDate,
          payload.endDate || '', 'Active', payload.notes || '', payload.createdAt || nowStamp()]);
      return { subscriptionId: row('SELECT last_insert_rowid() AS id').id, subNo };
    });
  }

  function setSubscriptionStatus(id, status) {
    return transaction(() => {
      const sub = row('SELECT * FROM subscriptions WHERE id = ?', [Number(id)]);
      if (!sub) throw new Error('Subscription not found.');
      const allowed = { Paused: ['Active'], Active: ['Paused'], Cancelled: ['Active', 'Paused'] };
      if (!allowed[status] || !allowed[status].includes(sub.status)) throw new Error(`Cannot change a ${sub.status.toLowerCase()} subscription to ${status.toLowerCase()}.`);
      run('UPDATE subscriptions SET status = ? WHERE id = ?', [status, sub.id]);
      return { ok: true };
    });
  }

  // Raises the next invoice as a draft (stock moves when it is issued) and moves the schedule on.
  function generateSubscriptionInvoice(id) {
    return transaction(() => {
      const sub = row('SELECT * FROM subscriptions WHERE id = ?', [Number(id)]);
      if (!sub || sub.status !== 'Active') throw new Error('Only active subscriptions can be invoiced.');
      if (sub.end_date && sub.next_date > sub.end_date) throw new Error('This subscription has passed its end date.');
      const customer = row('SELECT * FROM customers WHERE id = ?', [sub.customer_id]);
      const invoiceDate = sub.next_date;
      const due = new Date(`${invoiceDate}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + (customer.terms_days || 0));
      const result = insertInvoiceRow({
        customerId: sub.customer_id, invoiceDate, dueDate: due.toISOString().slice(0, 10), status: 'Draft',
        items: [{ productId: sub.product_id, qty: sub.qty, rate: sub.rate }], notes: `Subscription ${sub.sub_no} (${sub.frequency.toLowerCase()})`
      }, { deductStock: false });
      run('UPDATE invoices SET subscription_id = ? WHERE id = ?', [sub.id, result.invoiceId]);
      const next = advanceDate(sub.next_date, sub.frequency, Number(sub.start_date.slice(8, 10)));
      const finished = sub.end_date && next > sub.end_date;
      run('UPDATE subscriptions SET next_date = ?, invoice_count = invoice_count + 1, status = ? WHERE id = ?',
        [next, finished ? 'Expired' : 'Active', sub.id]);
      return result;
    });
  }

  const SO_OPEN = ['Draft', 'Confirmed', 'Partially invoiced'];

  // What is still to be fulfilled on a sales order, per product. Counts every invoice raised
  // against the order, plus challans that are dispatched (or drafted) but not yet invoiced.
  function soRemaining(soId) {
    return rows('SELECT product_id, SUM(qty) AS qty, SUM(qty * rate) / SUM(qty) AS rate FROM so_items WHERE so_id = ? GROUP BY product_id ORDER BY MIN(id)', [soId]).map((it) => {
      const invoiced = row(
        `SELECT COALESCE(SUM(ii.qty), 0) AS q FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
          WHERE i.so_id = ? AND ii.product_id = ?`, [soId, it.product_id]).q;
      const onChallan = row(
        `SELECT COALESCE(SUM(di.qty), 0) AS q FROM dc_items di JOIN delivery_challans d ON d.id = di.dc_id
          WHERE d.so_id = ? AND di.product_id = ? AND d.status IN ('Draft', 'Dispatched', 'Delivered')`, [soId, it.product_id]).q;
      return {
        productId: it.product_id, ordered: it.qty, rate: round2(it.rate), invoiced, onChallan,
        remaining: round3(Math.max(0, it.qty - invoiced - onChallan))
      };
    });
  }

  // Goods are shipped and billed once: a challan, or an invoice without one, takes only what is left on the order.
  function checkSoRemaining(so, items) {
    const left = soRemaining(so.id);
    const asked = {};
    items.forEach((it) => { asked[it.productId] = (asked[it.productId] || 0) + it.qty; });
    Object.entries(asked).forEach(([productId, qty]) => {
      const line = left.find((r) => r.productId === Number(productId));
      const { grade } = row('SELECT grade FROM products WHERE id = ?', [Number(productId)]);
      if (!line) throw new Error(`${grade} is not on ${so.so_no}. Remove the line, or clear "Against sales order".`);
      if (qty > line.remaining + 1e-9) throw new Error(`Only ${qtyText(line.remaining)} MT of ${grade} is left on ${so.so_no}; ${qtyText(qty)} MT entered.`);
    });
  }

  function refreshSoStatus(soId) {
    const so = row('SELECT * FROM sales_orders WHERE id = ?', [soId]);
    if (!so || !SO_OPEN.includes(so.status)) return;
    const progress = soRemaining(soId);
    const openChallans = row("SELECT COUNT(*) AS c FROM delivery_challans WHERE so_id = ? AND status IN ('Draft', 'Dispatched', 'Delivered')", [soId]).c;
    const anyInvoiced = progress.some((p) => p.invoiced > 0);
    const fullyInvoiced = progress.every((p) => p.remaining <= 1e-9) && openChallans === 0;
    if (fullyInvoiced) run("UPDATE sales_orders SET status = 'Invoiced' WHERE id = ?", [soId]);
    else if (anyInvoiced) run("UPDATE sales_orders SET status = 'Partially invoiced' WHERE id = ?", [soId]);
  }

  const itemsWithProduct = (table, fk, id) => rows(
    `SELECT i.*, p.name AS product_name, p.grade, p.code, p.tank_category FROM ${table} i LEFT JOIN products p ON p.id = i.product_id WHERE ${fk} = ? ORDER BY i.id`,
    [id]
  );

  function getQuotes(today = dateOffset(0)) {
    return rows(
      `SELECT q.*, c.name AS customer_name, c.state AS customer_state FROM quotes q
         LEFT JOIN customers c ON c.id = q.customer_id ORDER BY q.id DESC`
    ).map((q) => ({
      ...q,
      items: itemsWithProduct('quote_items', 'quote_id', q.id),
      display_status: ['Draft', 'Sent'].includes(q.status) && q.expiry_date && q.expiry_date < today ? 'Expired' : q.status
    }));
  }

  function getChallans() {
    return rows(
      `SELECT d.*, c.name AS customer_name, c.state AS customer_state, o.so_no, i.invoice_no FROM delivery_challans d
         LEFT JOIN customers c ON c.id = d.customer_id LEFT JOIN sales_orders o ON o.id = d.so_id
         LEFT JOIN invoices i ON i.dc_id = d.id ORDER BY d.id DESC`
    ).map((d) => ({ ...d, items: itemsWithProduct('dc_items', 'dc_id', d.id) }));
  }

  function getSalesReturns() {
    return rows(
      `SELECT r.*, c.name AS customer_name, i.invoice_no, n.cn_no, n.total AS credit_total FROM sales_returns r
         LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN invoices i ON i.id = r.invoice_id
         LEFT JOIN credit_notes n ON n.id = r.credit_note_id ORDER BY r.id DESC`
    ).map((r) => ({ ...r, items: itemsWithProduct('sr_items', 'sr_id', r.id) }));
  }

  function getCreditNotes() {
    return rows(
      `SELECT n.*, c.name AS customer_name, i.invoice_no, r.sr_no FROM credit_notes n
         LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN invoices i ON i.id = n.invoice_id
         LEFT JOIN sales_returns r ON r.id = n.sr_id ORDER BY n.id DESC`
    ).map((n) => ({ ...n, balance: round2(n.total - n.applied_amount - n.refunded_amount) }));
  }

  function getPayments() {
    return rows(
      `SELECT p.*, i.invoice_no, i.customer_id, c.name AS customer_name FROM payments p
         JOIN invoices i ON i.id = p.invoice_id LEFT JOIN customers c ON c.id = i.customer_id
        ORDER BY p.payment_date DESC, p.id DESC`
    );
  }

  // The product lines of any sales document: quantities to the kilogram, rates to the paisa.
  function cleanDocItems(items) {
    const clean = (items || []).filter((it) => it.productId && Number(it.qty) !== 0)
      .map((it) => ({ productId: Number(it.productId), qty: round3(it.qty), rate: round2(it.rate) }));
    if (!clean.length) throw new Error('Add at least one product line with a quantity.');
    clean.forEach((it) => {
      const product = row('SELECT grade FROM products WHERE id = ?', [it.productId]);
      if (!product) throw new Error('A line has an unknown product.');
      if (!(it.qty > 0)) throw new Error(`Enter a quantity above 0 for ${product.grade}.`);
      if (!(it.rate > 0)) throw new Error(`Enter a rate above ₹ 0 for ${product.grade}.`);
    });
    return clean;
  }

  // Deliveries, invoices and returns are matched to their order by product, so a product has one rate per document.
  function checkOneRate(items) {
    const rates = {};
    items.forEach((it) => {
      if (rates[it.productId] !== undefined && rates[it.productId] !== it.rate) {
        const { grade } = row('SELECT grade FROM products WHERE id = ?', [it.productId]);
        throw new Error(`${grade} is on two lines at different rates. Use one rate, or a separate document for the other rate.`);
      }
      rates[it.productId] = it.rate;
    });
  }

  // ---------- Quotes (estimates)

  function insertQuoteRow(payload) {
    const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
    if (!customer) throw new Error('Select a customer for this quote.');
    const items = cleanDocItems(payload.items);
    checkOneRate(items);
    const totals = computeTotals(items, customer.state);
    const quoteNo = nextDocNo('quotes', 'quote_no', yearly('QT'), 16);
    run(`INSERT INTO quotes (quote_no, customer_id, quote_date, expiry_date, status, notes, subtotal, tax_total, total, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [quoteNo, customer.id, payload.quoteDate, payload.expiryDate || '', payload.status, payload.notes || '',
        totals.subtotal, totals.taxTotal, totals.total, payload.createdAt || nowStamp()]);
    const quoteId = row('SELECT last_insert_rowid() AS id').id;
    items.forEach((it) => run('INSERT INTO quote_items (quote_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
      [quoteId, it.productId, it.qty, it.rate, lineAmount(it)]));
    return { quoteId, quoteNo, totals };
  }

  function saveQuote(payload) {
    return transaction(() => {
      const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
      if (!customer) throw new Error('Select a customer for this quote.');
      checkDate(payload.quoteDate, 'quote date');
      if (payload.expiryDate) checkDate(payload.expiryDate, 'expiry date');
      if (payload.expiryDate && payload.expiryDate < payload.quoteDate) throw new Error('Expiry date cannot be before the quote date.');
      const status = payload.status === 'Sent' ? 'Sent' : 'Draft';
      if (!payload.id) return insertQuoteRow({ ...payload, status });

      const quoteId = Number(payload.id);
      const existing = row('SELECT * FROM quotes WHERE id = ?', [quoteId]);
      if (!existing || !['Draft', 'Sent'].includes(existing.status)) throw new Error('Only draft or sent quotes can be edited.');
      const items = cleanDocItems(payload.items);
      checkOneRate(items);
      const totals = computeTotals(items, customer.state);
      run('UPDATE quotes SET customer_id=?, quote_date=?, expiry_date=?, status=?, notes=?, subtotal=?, tax_total=?, total=? WHERE id=?',
        [customer.id, payload.quoteDate, payload.expiryDate || '', status, payload.notes || '', totals.subtotal, totals.taxTotal, totals.total, quoteId]);
      run('DELETE FROM quote_items WHERE quote_id = ?', [quoteId]);
      items.forEach((it) => run('INSERT INTO quote_items (quote_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
        [quoteId, it.productId, it.qty, it.rate, lineAmount(it)]));
      return { quoteId, quoteNo: existing.quote_no, totals };
    });
  }

  function setQuoteStatus(id, status) {
    return transaction(() => {
      const q = row('SELECT * FROM quotes WHERE id = ?', [Number(id)]);
      if (!q) throw new Error('Quote not found.');
      const allowed = { Sent: ['Draft'], Accepted: ['Draft', 'Sent'], Declined: ['Draft', 'Sent'] };
      if (!allowed[status] || !allowed[status].includes(q.status)) throw new Error(`Cannot mark a ${q.status.toLowerCase()} quote as ${status.toLowerCase()}.`);
      run('UPDATE quotes SET status = ? WHERE id = ?', [status, q.id]);
      return { ok: true };
    });
  }

  function convertQuoteToOrder(id, createdBy) {
    return transaction(() => {
      const q = row('SELECT * FROM quotes WHERE id = ?', [Number(id)]);
      if (!q || !['Draft', 'Sent', 'Accepted'].includes(q.status)) throw new Error('That quote has already been converted or declined.');
      const items = rows('SELECT product_id AS productId, qty, rate FROM quote_items WHERE quote_id = ?', [q.id]);
      const result = saveSalesOrder({
        customerId: q.customer_id, orderDate: dateOffset(0), expectedDate: dateOffset(3), status: 'Confirmed',
        notes: q.notes ? `${q.notes} (from ${q.quote_no})` : `From ${q.quote_no}`, items, createdBy
      });
      run("UPDATE quotes SET status = 'Converted', converted_to = ? WHERE id = ?", [result.soNo, q.id]);
      return result;
    });
  }

  // ---------- Delivery challans (dispatch)

  function insertChallanRow(payload, { deductStock }) {
    const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
    if (!customer) throw new Error('Select a customer for this delivery challan.');
    const items = cleanDocItems(payload.items);
    checkOneRate(items);
    if (payload.soId) {
      const so = row('SELECT * FROM sales_orders WHERE id = ?', [Number(payload.soId)]);
      if (!so || !SO_OPEN.includes(so.status)) throw new Error('That sales order is no longer open.');
      if (so.customer_id !== customer.id) throw new Error('The challan customer must match the sales order.');
      if (payload.dcDate < so.order_date) throw new Error(`The challan date cannot be before the order date of ${so.so_no}.`);
      checkSoRemaining(so, items);
    }
    if (deductStock) applyStockDeduction(items, productsOf(items));
    const dcNo = nextDocNo('delivery_challans', 'dc_no', yearly('DC'), 50);
    const total = round2(items.reduce((s, it) => s + lineAmount(it), 0));
    run(`INSERT INTO delivery_challans (dc_no, customer_id, so_id, dc_date, vehicle_no, driver, status, notes, total, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [dcNo, customer.id, payload.soId ? Number(payload.soId) : null, payload.dcDate, payload.vehicleNo || '', payload.driver || '',
        payload.status, payload.notes || '', total, payload.createdAt || nowStamp()]);
    const dcId = row('SELECT last_insert_rowid() AS id').id;
    items.forEach((it) => run('INSERT INTO dc_items (dc_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
      [dcId, it.productId, it.qty, it.rate, lineAmount(it)]));
    return { dcId, dcNo };
  }

  function saveChallan(payload) {
    return transaction(() => {
      checkDate(payload.dcDate, 'challan date');
      const dispatch = Boolean(payload.dispatch);
      if (dispatch && payload.dcDate > dateOffset(0)) throw new Error('Goods cannot be dispatched with a future date. Save the challan as a draft instead.');
      if (dispatch && !String(payload.vehicleNo || '').trim()) throw new Error('Enter the vehicle / tanker number before dispatching.');
      return insertChallanRow({ ...payload, status: dispatch ? 'Dispatched' : 'Draft' }, { deductStock: dispatch });
    });
  }

  function setChallanStatus(id, status, { vehicleNo } = {}) {
    return transaction(() => {
      const dc = row('SELECT * FROM delivery_challans WHERE id = ?', [Number(id)]);
      if (!dc) throw new Error('Delivery challan not found.');
      if (status === 'Dispatched') {
        if (dc.status !== 'Draft') throw new Error('Only draft challans can be dispatched.');
        const vehicle = String(vehicleNo || dc.vehicle_no || '').trim();
        if (!vehicle) throw new Error('Enter the vehicle / tanker number before dispatching.');
        const so = dc.so_id ? row('SELECT * FROM sales_orders WHERE id = ?', [dc.so_id]) : null;
        if (so && so.status === 'Cancelled') throw new Error(`${so.so_no} was cancelled, so this challan cannot be dispatched.`);
        const items = rows('SELECT product_id AS productId, qty FROM dc_items WHERE dc_id = ?', [dc.id]);
        applyStockDeduction(items, productsOf(items));
        // The challan carries the day the goods left, not the day the draft was written.
        run('UPDATE delivery_challans SET vehicle_no = ?, dc_date = ? WHERE id = ?', [vehicle, dateOffset(0), dc.id]);
      } else if (status === 'Delivered') {
        if (dc.status !== 'Dispatched') throw new Error('Only dispatched challans can be marked delivered.');
      } else if (status === 'Cancelled') {
        if (dc.status !== 'Draft') throw new Error('Only draft challans can be cancelled; dispatched goods need a sales return.');
      } else {
        throw new Error('Unknown challan status.');
      }
      run('UPDATE delivery_challans SET status = ? WHERE id = ?', [status, dc.id]);
      if (dc.so_id) refreshSoStatus(dc.so_id);
      return { ok: true };
    });
  }

  // ---------- Sales returns & credit notes

  function insertCreditNote({ customerId, invoiceId, srId, date, reason, items, customerState, createdAt }) {
    const totals = computeTotals(items, customerState);
    const cnNo = nextDocNo('credit_notes', 'cn_no', yearly('CN'), 8);
    run(`INSERT INTO credit_notes (cn_no, customer_id, invoice_id, sr_id, cn_date, reason, subtotal, cgst, sgst, igst, total, status, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [cnNo, customerId, invoiceId || null, srId || null, date, reason || '', totals.subtotal, totals.cgst, totals.sgst, totals.igst,
        totals.total, 'Open', createdAt || nowStamp()]);
    return { cnId: row('SELECT last_insert_rowid() AS id').id, cnNo, totals };
  }

  function returnableQty(invoiceId) {
    const invoiced = rows(
      `SELECT i.product_id, SUM(i.qty) AS qty, SUM(i.qty * i.rate) / SUM(i.qty) AS rate, MAX(i.description) AS description
         FROM invoice_items i WHERE i.invoice_id = ? GROUP BY i.product_id`,
      [invoiceId]
    );
    return invoiced.map((it) => {
      const returned = row(
        'SELECT COALESCE(SUM(s.qty), 0) AS q FROM sr_items s JOIN sales_returns r ON r.id = s.sr_id WHERE r.invoice_id = ? AND s.product_id = ?',
        [invoiceId, it.product_id]
      ).q;
      return { productId: it.product_id, description: it.description, rate: round2(it.rate), invoiced: it.qty, returned, returnable: round3(it.qty - returned) };
    });
  }

  function createSalesReturn(payload, { seeded = false } = {}) {
    const work = () => {
      const inv = row('SELECT i.*, c.state AS customer_state FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?', [Number(payload.invoiceId)]);
      if (!inv || inv.status === 'Draft') throw new Error('Select an issued invoice to return goods against.');
      const limits = returnableQty(inv.id);
      const items = (payload.items || []).filter((it) => Number(it.qty) > 0).map((it) => {
        const lim = limits.find((l) => l.productId === Number(it.productId));
        if (!lim) throw new Error('A returned product is not on this invoice.');
        if (Number(it.qty) > lim.returnable + 1e-9) throw new Error(`Only ${lim.returnable} MT of ${lim.description} can still be returned.`);
        return { productId: lim.productId, qty: round3(it.qty), rate: lim.rate };
      });
      if (!items.length) throw new Error('Enter a return quantity for at least one product.');

      const restock = Boolean(payload.restock);
      if (restock) {
        const byCat = {};
        items.forEach((it) => {
          const cat = row('SELECT tank_category FROM products WHERE id = ?', [it.productId]).tank_category;
          byCat[cat] = (byCat[cat] || 0) + it.qty;
        });
        Object.entries(byCat).forEach(([cat, qty]) => {
          const tank = row('SELECT * FROM tanks WHERE category = ? ORDER BY (capacity_mt - current_mt) DESC LIMIT 1', [cat]);
          if (!tank || tankSpace(tank).free + 1e-9 < qty) {
            throw new Error(`Not enough free space in the ${tank ? tank.name : 'storage tank'} to take the return back.`);
          }
          run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [qty, tank.id]);
        });
      }

      const date = payload.date || dateOffset(0);
      checkDate(date, 'return date');
      const srNo = nextDocNo('sales_returns', 'sr_no', yearly('SR'), 5);
      run('INSERT INTO sales_returns (sr_no, invoice_id, customer_id, return_date, reason, restocked, created_at) VALUES (?,?,?,?,?,?,?)',
        [srNo, inv.id, inv.customer_id, date, payload.reason || '', restock ? 1 : 0, payload.createdAt || nowStamp()]);
      const srId = row('SELECT last_insert_rowid() AS id').id;
      items.forEach((it) => run('INSERT INTO sr_items (sr_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
        [srId, it.productId, it.qty, it.rate, lineAmount(it)]));
      const cn = insertCreditNote({
        customerId: inv.customer_id, invoiceId: inv.id, srId, date,
        reason: `Sales return ${srNo}${payload.reason ? ': ' + payload.reason : ''}`,
        items, customerState: inv.customer_state, createdAt: payload.createdAt
      });
      run('UPDATE sales_returns SET credit_note_id = ? WHERE id = ?', [cn.cnId, srId]);
      return { srId, srNo, cnId: cn.cnId, cnNo: cn.cnNo, creditTotal: cn.totals.total };
    };
    return seeded ? work() : transaction(work);
  }

  function saveCreditNote(payload) {
    return transaction(() => {
      const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
      if (!customer) throw new Error('Select a customer.');
      const amount = round2(payload.amount);
      if (!(amount > 0)) throw new Error('Enter the credit amount before GST.');
      if (!String(payload.reason || '').trim()) throw new Error('Give a reason for the credit note (e.g. rate difference).');
      if (payload.invoiceId) {
        const inv = row('SELECT * FROM invoices WHERE id = ? AND customer_id = ?', [Number(payload.invoiceId), customer.id]);
        if (!inv) throw new Error('The referenced invoice does not belong to this customer.');
      }
      return insertCreditNote({
        customerId: customer.id, invoiceId: payload.invoiceId, date: payload.date || dateOffset(0), reason: payload.reason.trim(),
        items: [{ qty: 1, rate: amount }], customerState: customer.state
      });
    });
  }

  function applyCreditNote({ cnId, invoiceId, amount, date }) {
    return transaction(() => {
      const cn = row('SELECT * FROM credit_notes WHERE id = ?', [Number(cnId)]);
      if (!cn || cn.status !== 'Open') throw new Error('This credit note has no credit left.');
      const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(invoiceId)]);
      if (!inv || !['Unpaid', 'Partially paid'].includes(inv.status)) throw new Error('Pick an open invoice to apply the credit to.');
      if (inv.customer_id !== cn.customer_id) throw new Error('Credit can only be applied to the same customer’s invoices.');
      const value = round2(amount);
      const available = round2(cn.total - cn.applied_amount - cn.refunded_amount);
      const due = round2(inv.total - inv.amount_paid);
      if (!(value > 0)) throw new Error('Amount must be greater than zero.');
      if (value > available) throw new Error(`Only ₹ ${available.toLocaleString('en-IN')} credit is available.`);
      if (value > due) throw new Error(`The invoice balance is only ₹ ${due.toLocaleString('en-IN')}.`);
      run('INSERT INTO payments (invoice_id, payment_date, amount, mode, reference) VALUES (?,?,?,?,?)',
        [inv.id, date || dateOffset(0), value, 'Credit note', cn.cn_no]);
      const paid = round2(inv.amount_paid + value);
      run('UPDATE invoices SET amount_paid = ?, status = ? WHERE id = ?', [paid, paid >= inv.total ? 'Paid' : 'Partially paid', inv.id]);
      const applied = round2(cn.applied_amount + value);
      run('UPDATE credit_notes SET applied_amount = ?, status = ? WHERE id = ?',
        [applied, round2(applied + cn.refunded_amount) >= cn.total ? 'Closed' : 'Open', cn.id]);
      return { ok: true };
    });
  }

  function refundCreditNote({ cnId, amount }) {
    return transaction(() => {
      const cn = row('SELECT * FROM credit_notes WHERE id = ?', [Number(cnId)]);
      if (!cn || cn.status !== 'Open') throw new Error('This credit note has no credit left.');
      const value = round2(amount);
      const available = round2(cn.total - cn.applied_amount - cn.refunded_amount);
      if (!(value > 0) || value > available) throw new Error(`Refund must be more than ₹ 0 and at most ₹ ${available.toLocaleString('en-IN')}.`);
      const refunded = round2(cn.refunded_amount + value);
      run('UPDATE credit_notes SET refunded_amount = ?, status = ? WHERE id = ?',
        [refunded, round2(refunded + cn.applied_amount) >= cn.total ? 'Closed' : 'Open', cn.id]);
      return { ok: true };
    });
  }

  // The first two digits of a GSTIN are the state code.
  const GST_STATE_CODES = {
    Maharashtra: '27', Gujarat: '24', 'Madhya Pradesh': '23', Karnataka: '29', Goa: '30', Telangana: '36',
    Rajasthan: '08', Chhattisgarh: '22', 'Andhra Pradesh': '37', Delhi: '07'
  };

  function saveCustomer(payload) {
    return transaction(() => {
      if (!String(payload.name || '').trim()) throw new Error('Customer name is required.');
      if (!payload.state) throw new Error('Select the customer state (needed for GST).');
      const gstin = String(payload.gstin || '').trim().toUpperCase();
      if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) throw new Error('GSTIN must be 15 characters, starting with the 2-digit state code.');
      const code = GST_STATE_CODES[payload.state];
      if (gstin && code && gstin.slice(0, 2) !== code) throw new Error(`GSTIN ${gstin} does not belong to ${payload.state} (it should start with ${code}). The state decides which GST applies.`);
      const same = row('SELECT name FROM customers WHERE (? != \'\' AND gstin = ?) OR (LOWER(name) = LOWER(?) AND state = ?)',
        [gstin, gstin, payload.name.trim(), payload.state]);
      if (same) throw new Error(`${same.name} is already in the customer list.`);
      const terms = payload.termsDays === '' || payload.termsDays == null ? 30 : Number(payload.termsDays); // 0 = due on receipt
      run('INSERT INTO customers (name, gstin, state, city, terms_days, phone) VALUES (?,?,?,?,?,?)',
        [payload.name.trim(), gstin, payload.state, payload.city || '', terms >= 0 ? terms : 30, payload.phone || '']);
      return { customerId: row('SELECT last_insert_rowid() AS id').id };
    });
  }

  function saveSalesOrder(payload) {
    return transaction(() => {
      const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
      if (!customer) throw new Error('Select a customer for this order.');
      checkDate(payload.orderDate, 'order date');
      if (payload.expectedDate) checkDate(payload.expectedDate, 'expected shipment date');
      if (payload.expectedDate && payload.expectedDate < payload.orderDate) throw new Error('Expected shipment cannot be before the order date.');
      const items = cleanDocItems(payload.items);
      checkOneRate(items);
      const totals = computeTotals(items, customer.state);
      const status = payload.status === 'Confirmed' ? 'Confirmed' : 'Draft';
      let soId = payload.id ? Number(payload.id) : null;
      let soNo;
      if (soId) {
        const existing = row('SELECT * FROM sales_orders WHERE id = ?', [soId]);
        if (!existing) throw new Error('This sales order no longer exists.');
        if (!['Draft', 'Confirmed'].includes(existing.status)) throw new Error(`A ${existing.status.toLowerCase()} order cannot be edited.`);
        soNo = existing.so_no;
        // Once goods are on a challan or an invoice, the order must still cover them.
        soRemaining(soId).forEach((r) => {
          const used = round3(r.invoiced + r.onChallan);
          if (used <= 0) return;
          if (customer.id !== existing.customer_id) throw new Error(`${soNo} already has a challan or invoice, so its customer cannot be changed.`);
          if (status === 'Draft' && existing.status !== 'Draft') throw new Error(`${soNo} already has a challan or invoice, so it cannot go back to draft.`);
          const kept = items.filter((it) => it.productId === r.productId).reduce((s, it) => s + it.qty, 0);
          if (kept + 1e-9 < used) {
            const { grade } = row('SELECT grade FROM products WHERE id = ?', [r.productId]);
            throw new Error(`${qtyText(used)} MT of ${grade} is already on a challan or invoice, so the order cannot be less than that.`);
          }
        });
        run(`UPDATE sales_orders SET customer_id=?, order_date=?, expected_date=?, status=?, notes=?, subtotal=?, tax_total=?, total=? WHERE id=?`,
          [customer.id, payload.orderDate, payload.expectedDate || '', status, payload.notes || '', totals.subtotal, totals.taxTotal, totals.total, soId]);
        run('DELETE FROM so_items WHERE so_id = ?', [soId]);
      } else {
        soNo = nextDocNo('sales_orders', 'so_no', yearly('SO'), 43);
        run(`INSERT INTO sales_orders (so_no, customer_id, order_date, expected_date, status, notes, subtotal, tax_total, total, created_by, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [soNo, customer.id, payload.orderDate, payload.expectedDate || '', status, payload.notes || '', totals.subtotal, totals.taxTotal, totals.total, payload.createdBy || '', nowStamp()]);
        soId = row('SELECT last_insert_rowid() AS id').id;
      }
      items.forEach((it) => run('INSERT INTO so_items (so_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
        [soId, it.productId, it.qty, it.rate, lineAmount(it)]));
      return { soId, soNo, totals };
    });
  }

  function setSalesOrderStatus(id, status) {
    return transaction(() => {
      const so = row('SELECT * FROM sales_orders WHERE id = ?', [Number(id)]);
      if (!so) throw new Error('Sales order not found.');
      const allowed = { Confirmed: ['Draft'], Cancelled: ['Draft', 'Confirmed'] };
      if (!allowed[status] || !allowed[status].includes(so.status)) throw new Error(`Cannot change a ${so.status} order to ${status}.`);
      if (status === 'Cancelled') {
        const dc = row("SELECT * FROM delivery_challans WHERE so_id = ? AND status != 'Cancelled' ORDER BY id DESC LIMIT 1", [so.id]);
        if (dc) {
          throw new Error(dc.status === 'Draft'
            ? `${so.so_no} has a draft challan (${dc.dc_no}). Cancel the challan first.`
            : `Goods for ${so.so_no} have already left on ${dc.dc_no}. Invoice that challan instead of cancelling the order.`);
        }
        const inv = row('SELECT invoice_no FROM invoices WHERE so_id = ? LIMIT 1', [so.id]);
        if (inv) throw new Error(`${so.so_no} is already on ${inv.invoice_no}, so it cannot be cancelled.`);
      }
      run('UPDATE sales_orders SET status = ? WHERE id = ?', [status, so.id]);
      return { ok: true };
    });
  }

  function createInvoice(payload) {
    return transaction(() => {
      checkDate(payload.invoiceDate, 'invoice date');
      checkDate(payload.dueDate, 'due date');
      if (payload.dueDate < payload.invoiceDate) throw new Error('Due date cannot be before the invoice date.');
      let dc = null;
      let items = payload.items;
      let soId = payload.soId ? Number(payload.soId) : null;
      if (payload.dcId) {
        dc = row('SELECT * FROM delivery_challans WHERE id = ?', [Number(payload.dcId)]);
        if (!dc || !['Dispatched', 'Delivered'].includes(dc.status)) throw new Error('That delivery challan is not dispatched, or is already invoiced.');
        if (dc.customer_id !== Number(payload.customerId)) throw new Error('The invoice customer must match the delivery challan.');
        // Quantities come from what was actually dispatched; only rates can be adjusted.
        const sent = payload.items || [];
        items = rows('SELECT product_id AS productId, qty, rate FROM dc_items WHERE dc_id = ? ORDER BY id', [dc.id]).map((it, i) => {
          const line = sent[i] && Number(sent[i].productId) === it.productId ? sent[i] : sent.find((s) => Number(s.productId) === it.productId);
          return { ...it, rate: line ? line.rate : it.rate };
        });
        if (dc.so_id) soId = dc.so_id;
      }
      if (!dc) {
        items = cleanDocItems(items);
        checkOneRate(items);
      }
      // Goods on a challan were checked when it was made, and must always be billable.
      if (soId && !dc) {
        const so = row('SELECT * FROM sales_orders WHERE id = ?', [soId]);
        if (!so || !SO_OPEN.includes(so.status)) throw new Error('That sales order has already been invoiced or cancelled.');
        if (so.customer_id !== Number(payload.customerId)) throw new Error('The invoice customer must match the sales order.');
        checkSoRemaining(so, items);
      }
      if (payload.quoteId) {
        const quote = row('SELECT * FROM quotes WHERE id = ?', [Number(payload.quoteId)]);
        if (!quote || !['Draft', 'Sent', 'Accepted'].includes(quote.status)) throw new Error('That quote has already been converted or declined.');
        if (quote.customer_id !== Number(payload.customerId)) throw new Error(`${quote.quote_no} was made for another customer. Choose that customer, or start a new invoice.`);
      }
      const issue = Boolean(payload.issue);
      // Goods on a delivery challan already left the tank when the challan was dispatched.
      const result = insertInvoiceRow({ ...payload, items, soId, status: issue ? 'Unpaid' : 'Draft' }, { deductStock: issue && !dc });
      if (dc) {
        run('UPDATE invoices SET dc_id = ? WHERE id = ?', [dc.id, result.invoiceId]);
        run("UPDATE delivery_challans SET status = 'Invoiced' WHERE id = ?", [dc.id]);
      }
      if (soId) refreshSoStatus(soId);
      if (payload.quoteId) {
        run('UPDATE invoices SET quote_id = ? WHERE id = ?', [Number(payload.quoteId), result.invoiceId]);
        run("UPDATE quotes SET status = 'Converted', converted_to = ? WHERE id = ?", [result.invoiceNo, Number(payload.quoteId)]);
      }
      return result;
    });
  }

  function issueInvoice(id) {
    return transaction(() => {
      const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(id)]);
      if (!inv || inv.status !== 'Draft') throw new Error('Only draft invoices can be issued.');
      if (!inv.dc_id) {
        const items = rows('SELECT product_id AS productId, qty FROM invoice_items WHERE invoice_id = ?', [inv.id]);
        applyStockDeduction(items, productsOf(items));
      }
      run("UPDATE invoices SET status = 'Unpaid' WHERE id = ?", [inv.id]);
      return { ok: true };
    });
  }

  function recordPayment(payload) {
    return transaction(() => {
      const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(payload.invoiceId)]);
      if (!inv || !['Unpaid', 'Partially paid'].includes(inv.status)) throw new Error('This invoice is not open for payment.');
      const amount = round2(payload.amount);
      const balance = round2(inv.total - inv.amount_paid);
      if (!(amount > 0)) throw new Error('Payment amount must be greater than zero.');
      if (payload.date) checkDate(payload.date, 'payment date');
      if (amount > balance) throw new Error(`Payment exceeds the balance due (₹ ${balance.toLocaleString('en-IN')}).`);
      run('INSERT INTO payments (invoice_id, payment_date, amount, mode, reference) VALUES (?,?,?,?,?)',
        [inv.id, payload.date || dateOffset(0), amount, payload.mode || 'NEFT', payload.reference || '']);
      const paid = round2(inv.amount_paid + amount);
      run('UPDATE invoices SET amount_paid = ?, status = ? WHERE id = ?', [paid, paid >= inv.total ? 'Paid' : 'Partially paid', inv.id]);
      return { ok: true };
    });
  }

  function getInvoice(id) {
    const invoice = row(
      `SELECT i.*, c.name AS customer_name, c.gstin AS customer_gstin, c.state AS customer_state, c.city AS customer_city,
              c.phone AS customer_phone, o.so_no
         FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN sales_orders o ON o.id = i.so_id
        WHERE i.id = ?`,
      [Number(id)]
    );
    if (!invoice) return null;
    return {
      ...invoice,
      balance: round2(invoice.total - invoice.amount_paid),
      display_status: invoiceDisplayStatus(invoice),
      items: rows('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', [invoice.id]),
      payments: rows('SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date, id', [invoice.id]),
      dc_no: invoice.dc_id ? (row('SELECT dc_no FROM delivery_challans WHERE id = ?', [invoice.dc_id]) || {}).dc_no : null,
      returnable: returnableQty(invoice.id),
      credit_notes: rows('SELECT cn_no, total, cn_date FROM credit_notes WHERE invoice_id = ? ORDER BY id', [invoice.id])
    };
  }

  function salesSummary() {
    const today = dateOffset(0);
    const open = rows("SELECT * FROM invoices WHERE status IN ('Unpaid', 'Partially paid')");
    // What physically left today: dispatched challans, plus invoices issued without a challan.
    const loads = rows(`SELECT 'dc' || d.id AS load, i.qty FROM delivery_challans d JOIN dc_items i ON i.dc_id = d.id
        WHERE d.status IN ('Dispatched', 'Delivered', 'Invoiced') AND d.dc_date = ?
      UNION ALL
      SELECT 'inv' || v.id, i.qty FROM invoices v JOIN invoice_items i ON i.invoice_id = v.id
        WHERE v.status != 'Draft' AND v.dc_id IS NULL AND v.invoice_date = ?`, [today, today]);
    return {
      receivables: round2(open.reduce((s, inv) => s + inv.total - inv.amount_paid, 0)),
      overdueCount: open.filter((inv) => inv.due_date < today).length,
      overdueAmount: round2(open.filter((inv) => inv.due_date < today).reduce((s, inv) => s + inv.total - inv.amount_paid, 0)),
      dispatchedTodayMt: round2(loads.reduce((s, l) => s + l.qty, 0)),
      dispatchedTodayTrucks: new Set(loads.map((l) => l.load)).size
    };
  }

  // ---------- Custom dashboards ----------

  function getDashboards() {
    return rows('SELECT * FROM dashboards ORDER BY id').map((d) => {
      let widgets = [];
      try { widgets = JSON.parse(d.widgets) || []; } catch (_) { widgets = []; }
      return { ...d, widgets };
    });
  }

  function saveDashboard(payload) {
    return transaction(() => {
      const name = String(payload.name || '').trim();
      if (!name) throw new Error('Give the dashboard a name.');
      if (name.length > 40) throw new Error('Keep the dashboard name to 40 characters or fewer.');
      if (name.toLowerCase() === 'overview') throw new Error('"Overview" is the built-in dashboard. Pick another name.');
      const clash = row('SELECT id FROM dashboards WHERE LOWER(name) = LOWER(?) AND id != ?', [name, Number(payload.id) || 0]);
      if (clash) throw new Error(`A dashboard named "${name}" already exists.`);
      // size = column span (1–4); h = row span on the 8px grid, 0 = auto-fit to content.
      const widgets = JSON.stringify((payload.widgets || []).map((w) => ({
        type: String(w.type),
        size: Math.min(4, Math.max(1, Number(w.size) || 1)),
        h: Math.min(150, Math.max(0, Math.round(Number(w.h) || 0)))
      })));
      if (payload.id) {
        if (!row('SELECT id FROM dashboards WHERE id = ?', [Number(payload.id)])) throw new Error('Dashboard not found.');
        run('UPDATE dashboards SET name = ?, widgets = ? WHERE id = ?', [name, widgets, Number(payload.id)]);
        return { id: Number(payload.id) };
      }
      run('INSERT INTO dashboards (name, widgets, is_default, created_by, created_at) VALUES (?,?,0,?,?)',
        [name, widgets, payload.createdBy || '', nowStamp()]);
      return { id: row('SELECT last_insert_rowid() AS id').id };
    });
  }

  function deleteDashboard(id) {
    return transaction(() => {
      run('DELETE FROM dashboards WHERE id = ?', [Number(id)]);
      return { ok: true };
    });
  }

  function setDefaultDashboard(id) {
    return transaction(() => {
      run('UPDATE dashboards SET is_default = 0');
      if (id) run('UPDATE dashboards SET is_default = 1 WHERE id = ?', [Number(id)]);
      return { ok: true };
    });
  }

  // Quantities only: this page is for the people who handle the material, so it carries no prices.
  function getInventory() {
    const pending = getQcRequests();
    const waitingPurchase = pending.purchase.filter((r) => r.status === 'Pending');
    const waitingBatches = pending.production.filter((r) => r.status === 'Pending' && !r.stock_posted);
    const tanks = rows('SELECT * FROM tanks ORDER BY id').map((t) => ({ ...t, under_qc_mt: qcReservedMt(t.id) }));
    const materials = MATERIALS.filter((m) => m.purchasable).map((m) => ({
      material: m.name,
      unit: m.unit,
      available: availableStock(m.name),
      underQc: round2(waitingPurchase.filter((r) => r.material === m.name).reduce((s, r) => s + r.qty, 0))
    }));
    const lots = rows(
      `SELECT l.lot_no, l.material, l.received_qty, l.remaining_qty, l.unit, l.received_at, l.qc_status,
              t.name AS tank_name, s.name AS supplier_name
         FROM raw_material_lots l LEFT JOIN tanks t ON t.id = l.tank_id LEFT JOIN suppliers s ON s.id = l.supplier_id
        ORDER BY l.received_at DESC, l.id DESC`
    );
    return { tanks, materials, lots, waitingReceipts: waitingPurchase.length, waitingBatches: waitingBatches.length };
  }

  function getWidgetData() {
    const today = dateOffset(0);
    const base = getDashboardData('30days');
    const sales = getSalesContext();
    const issued = sales.invoices.filter((inv) => inv.status !== 'Draft');
    const monthStart = today.slice(0, 8) + '01';
    const since30 = dateOffset(-29);

    const salesByProduct = {};
    issued.filter((inv) => inv.invoice_date >= since30).forEach((inv) => {
      rows('SELECT i.qty, i.amount, p.grade FROM invoice_items i JOIN products p ON p.id = i.product_id WHERE invoice_id = ?', [inv.id])
        .forEach((it) => { salesByProduct[it.grade] = (salesByProduct[it.grade] || 0) + it.amount; });
    });

    const aging = [
      { label: 'Not yet due', value: 0 }, { label: '1–15 days', value: 0 }, { label: '16–30 days', value: 0 },
      { label: '31–45 days', value: 0 }, { label: 'Over 45 days', value: 0 }
    ];
    issued.filter((inv) => inv.balance > 0).forEach((inv) => {
      const days = Math.round((new Date(today) - new Date(inv.due_date)) / 86400000);
      const idx = days <= 0 ? 0 : days <= 15 ? 1 : days <= 30 ? 2 : days <= 45 ? 3 : 4;
      aging[idx].value += inv.balance;
    });

    const purchaseOrders = getPurchaseOrders();
    const openPos = purchaseOrders.filter((po) => ['Open', 'Partially received'].includes(po.status));

    const spendByMaterial = {};
    rows("SELECT * FROM goods_receipts WHERE status = 'Confirmed' AND qc_result = 'Accepted' AND substr(created_at, 1, 10) >= ?", [since30])
      .forEach((g) => {
        const units = g.material === 'Bitumen' ? g.net_mt : g.net_mt * 1000;
        spendByMaterial[g.material] = (spendByMaterial[g.material] || 0) + units * g.landed_cost_per_unit;
      });

    return {
      ...base,
      qc: qcPendingCounts(),
      todayBatches: base.batches.filter((b) => b.created_at.slice(0, 10) === today),
      sales: {
        ...salesSummary(),
        monthSales: round2(issued.filter((inv) => inv.invoice_date >= monthStart).reduce((s, inv) => s + inv.subtotal, 0)),
        monthInvoiceCount: issued.filter((inv) => inv.invoice_date >= monthStart).length,
        openOrders: sales.orders.filter((o) => ['Confirmed', 'Partially invoiced'].includes(o.status)),
        byProduct: Object.entries(salesByProduct).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
        aging,
        topCustomers: sales.customers.filter((c) => c.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding).slice(0, 5),
        recentInvoices: sales.invoices.slice(0, 6)
      },
      purchases: {
        openPos,
        openPoValue: round2(openPos.reduce((s, po) => s + po.open_value, 0)),
        dueThisWeek: openPos.filter((po) => po.expected_date && po.expected_date <= dateOffset(7)).length,
        spendByMaterial: Object.entries(spendByMaterial).map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value),
        recentReceipts: rows('SELECT g.*, s.name AS supplier_name FROM goods_receipts g LEFT JOIN suppliers s ON s.id = g.supplier_id ORDER BY g.id DESC LIMIT 6')
      }
    };
  }

  window.DB = {
    async init() {
      if (database) return;
      if (typeof window.initSqlJs !== 'function') {
        throw new Error('The sql.js library did not load. Check your internet connection and reload the app.');
      }
      SQL = await window.initSqlJs({
        locateFile: (file) => `${SQL_JS_BASE}${file}`
      });
      // Databases saved by earlier versions hold the old fixed-date demo: they are replaced, not upgraded.
      LEGACY_DB_KEYS.forEach((key) => window.localStorage.removeItem(key));
      const saved = window.localStorage.getItem(DB_KEY);
      try {
        if (saved) openCopy(saved);
        else database = new SQL.Database();
        createSchema();
        const complete = row('SELECT COUNT(*) AS c FROM tanks').c > 0 && row('SELECT COUNT(*) AS c FROM products').c > 0;
        // A demo nobody has changed since an earlier day is rebuilt, so it always runs up to today.
        // Once someone records anything, their data is kept until they reset it.
        const staleDemo = complete && statValue('user_changes') === 0 && statValue('seed_date') !== dayNumber(dateOffset(0));
        if (!complete || staleDemo) rebuildDemo();
        ensureQcRequests();
      } catch (err) {
        database = undefined;
        if (!saved) throw err;
        console.error('Could not open the saved database:', err);
        const damaged = new Error('The data saved in this browser is damaged and cannot be opened.');
        damaged.damaged = true;
        throw damaged;
      }
      persist();
    },

    // For the start-up screen when the saved data cannot be opened.
    savedData: () => window.localStorage.getItem(DB_KEY),
    discardSaved: () => window.localStorage.removeItem(DB_KEY),

    // The plant's date and time (India), for forms and "today" checks.
    today: () => dateOffset(0),
    nowStamp,

    getDashboardData(range = 'today') {
      return getDashboardData(range);
    },

    getBatchDetails(id) {
      return { batch: row('SELECT * FROM production_batches WHERE id = ?', [Number(id)]), materials: rows('SELECT * FROM batch_materials WHERE batch_id = ?', [Number(id)]) };
    },

    getBatchContext(line = 'Line 1', draftId = null) {
      return getBatchContext(line, draftId);
    },

    saveBatch(payload) {
      return saveBatch(payload);
    },

    getGrnContext(draftId = null) {
      return getGrnContext(draftId);
    },
    deleteReceiptDraft,
    lotNoFor,

    saveReceipt(payload) {
      return saveReceipt(payload);
    },

    // Purchases & BOM
    MATERIALS,
    materialInfo,
    getProducts: () => rows('SELECT * FROM products ORDER BY id'),
    getSuppliers: () => rows('SELECT * FROM suppliers ORDER BY name'),
    latestRate,
    latestPurchaseRate,
    getBoms,
    nextBomNo: () => nextDocNo('boms', 'bom_no', 'BOM-', 0, 5),
    saveBom,
    deleteBom(id) {
      return transaction(() => {
        run("UPDATE boms SET status = 'Archived' WHERE id = ?", [Number(id)]);
        return { ok: true };
      });
    },
    planRequirements,
    getPurchaseOrders,
    getOpenPoItems,
    createPurchaseOrders,
    cancelPurchaseOrder,

    // Sales
    COMPANY_STATE,
    computeTotals,
    getSalesContext,
    saveSubscription,
    setSubscriptionStatus,
    generateSubscriptionInvoice,
    saveCustomer,
    saveSalesOrder,
    setSalesOrderStatus,
    createInvoice,
    issueInvoice,
    recordPayment,
    getInvoice,
    saveQuote,
    setQuoteStatus,
    convertQuoteToOrder,
    saveChallan,
    setChallanStatus,
    createSalesReturn: (payload) => createSalesReturn(payload),
    saveCreditNote,
    applyCreditNote,
    refundCreditNote,

    getInventory,

    // Dashboards
    getDashboards,
    saveDashboard,
    deleteDashboard,
    setDefaultDashboard,
    getWidgetData,

    // Quality control
    QC_TAG,
    getQcRequests,
    qcPendingCounts,
    decideQc,

    reset() {
      rebuildDemo();
      ensureQcRequests();
      persist();
    }
  };
})();
