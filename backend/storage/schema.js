// The database tables.
import { exec, rows } from './db.js';

// CREATE TABLE leaves an existing table as it is, so a column added later has to be added to older databases here.
function addColumn(table, column, type) {
  if (!rows(`PRAGMA table_info(${table})`).some((c) => c.name === column)) exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function createSchema() {
  exec(`
    CREATE TABLE IF NOT EXISTS tanks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      capacity_mt REAL NOT NULL,
      current_mt REAL NOT NULL,
      reorder_pct REAL NOT NULL DEFAULT 25,
      unit TEXT NOT NULL DEFAULT 'MT'
    );
    CREATE TABLE IF NOT EXISTS materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tank TEXT NOT NULL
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
      created_at TEXT NOT NULL,
      po_item_id INTEGER,
      reopened_by TEXT,
      received_by TEXT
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
      created_at TEXT NOT NULL,
      reopened_by TEXT
    );
    CREATE TABLE IF NOT EXISTS batch_materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      material TEXT NOT NULL,
      lot_no TEXT,
      qty REAL NOT NULL,
      unit TEXT NOT NULL,
      rate REAL NOT NULL,
      cost REAL NOT NULL,
      drawn_qty REAL
    );
    CREATE TABLE IF NOT EXISTS batch_containers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      capacity_kg REAL,
      count REAL
    );
    CREATE INDEX IF NOT EXISTS batch_containers_by_batch ON batch_containers (batch_id);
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
      phone TEXT,
      address TEXT,
      ship_to TEXT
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
      created_at TEXT NOT NULL,
      dc_id INTEGER,
      quote_id INTEGER,
      subscription_id INTEGER,
      for_dc_id INTEGER,
      bill_to TEXT,
      ship_to TEXT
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
      created_at TEXT NOT NULL,
      bill_to TEXT,
      ship_to TEXT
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
    -- What each save answered, see models/savedRequests.js
    CREATE TABLE IF NOT EXISTS saved_requests (
      id TEXT PRIMARY KEY,
      user_email TEXT NOT NULL,
      asked TEXT NOT NULL,
      answer TEXT NOT NULL,
      saved_at INTEGER NOT NULL
    );
    -- No longer used: diesel is a material now. Kept for the entries in older databases.
    CREATE TABLE IF NOT EXISTS diesel_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      log_date TEXT NOT NULL,
      kind TEXT NOT NULL,
      litres REAL NOT NULL,
      details TEXT NOT NULL,
      entered_by TEXT,
      created_at TEXT NOT NULL
    );
  `);
  addColumn('batch_materials', 'drawn_qty', 'REAL'); // exactly what left the lot; qty is rounded for the screen
  // Taken back from QC to correct it, see models/corrections.js. received_by keeps who received the goods.
  ['goods_receipts', 'production_batches'].forEach((table) => addColumn(table, 'reopened_by', 'TEXT'));
  addColumn('goods_receipts', 'received_by', 'TEXT');
  addColumn('production_batches', 'edits', 'INTEGER NOT NULL DEFAULT 0'); // goes up with every save, so an older screen cannot overwrite a newer draft
  addColumn('invoices', 'for_dc_id', 'INTEGER'); // an extra bill (HCl, water) for the truck of this challan
  // Bill to and ship to, see models/addresses.js. Older documents are filled in when the database is opened.
  addColumn('customers', 'address', 'TEXT');
  ['customers', 'delivery_challans', 'invoices'].forEach((table) => addColumn(table, 'ship_to', 'TEXT'));
  ['delivery_challans', 'invoices'].forEach((table) => addColumn(table, 'bill_to', 'TEXT'));
  // Lists look these up for every row. Without an index each look-up reads the whole table, and Cloudflare limits the rows read per day.
  Object.entries({
    batch_materials: ['batch_id'], goods_receipts: ['po_item_id', 'lot_no'], bom_components: ['bom_id'], po_items: ['po_id'],
    invoices: ['dc_id', 'customer_id'], invoice_items: ['invoice_id'], payments: ['invoice_id'], dc_items: ['dc_id'],
    sales_returns: ['invoice_id'], sr_items: ['sr_id'], credit_notes: ['invoice_id', 'customer_id'], qc_requests: ['ref_id']
  }).forEach(([table, columns]) => columns.forEach((column) => exec(`CREATE INDEX IF NOT EXISTS ${table}_by_${column} ON ${table} (${column})`)));
}
