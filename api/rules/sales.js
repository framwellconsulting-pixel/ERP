// Customers, quotes, sales orders, challans, invoices, payments, returns, credit notes and subscriptions.
import { rows, row, run, transaction } from '../db.js';
import {
  COMPANY_STATE, round2, round3, qtyText, dateOffset, nowStamp, nextDocNo, yearly, checkDate, lineAmount,
  computeTotals
} from './common.js';
import { tankSpace } from './stock.js';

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

// ---------- Sales: customers, sales orders, invoices, payments ----------

function invoiceDisplayStatus(inv, today = dateOffset(0)) {
  if ((inv.status === 'Unpaid' || inv.status === 'Partially paid') && inv.due_date < today) return 'Overdue';
  return inv.status;
}

export function getSalesContext() {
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

export function saveSubscription(payload) {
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

export function setSubscriptionStatus(id, status) {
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
export function generateSubscriptionInvoice(id) {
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
export function soRemaining(soId) {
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

export function saveQuote(payload) {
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

export function setQuoteStatus(id, status) {
  return transaction(() => {
    const q = row('SELECT * FROM quotes WHERE id = ?', [Number(id)]);
    if (!q) throw new Error('Quote not found.');
    const allowed = { Sent: ['Draft'], Accepted: ['Draft', 'Sent'], Declined: ['Draft', 'Sent'] };
    if (!allowed[status] || !allowed[status].includes(q.status)) throw new Error(`Cannot mark a ${q.status.toLowerCase()} quote as ${status.toLowerCase()}.`);
    run('UPDATE quotes SET status = ? WHERE id = ?', [status, q.id]);
    return { ok: true };
  });
}

export function convertQuoteToOrder(id, createdBy) {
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

export function saveChallan(payload) {
  return transaction(() => {
    checkDate(payload.dcDate, 'challan date');
    const dispatch = Boolean(payload.dispatch);
    if (dispatch && payload.dcDate > dateOffset(0)) throw new Error('Goods cannot be dispatched with a future date. Save the challan as a draft instead.');
    if (dispatch && !String(payload.vehicleNo || '').trim()) throw new Error('Enter the vehicle / tanker number before dispatching.');
    return insertChallanRow({ ...payload, status: dispatch ? 'Dispatched' : 'Draft' }, { deductStock: dispatch });
  });
}

export function setChallanStatus(id, status, { vehicleNo } = {}) {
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

export function createSalesReturn(payload, { seeded = false } = {}) {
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

export function saveCreditNote(payload) {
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

export function applyCreditNote({ cnId, invoiceId, amount, date }) {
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

export function refundCreditNote({ cnId, amount }) {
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

export function saveCustomer(payload) {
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

export function saveSalesOrder(payload) {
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

export function setSalesOrderStatus(id, status) {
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

export function createInvoice(payload) {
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

export function issueInvoice(id) {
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

export function recordPayment(payload) {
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

export function getInvoice(id) {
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

export function salesSummary() {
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

export const getProducts = () => rows('SELECT * FROM products ORDER BY id');
