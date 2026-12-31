// Invoices and the payments against them.
import { rows, row, run, transaction } from '../storage/db.js';
import { dateOffset, nowStamp, nextDocNo, financialYearly, addDays, checkDate, checkPastDate, fieldText, PAYMENT_MODES, round2, lineAmount, computeTotals } from './common.js';
import { customerAddresses, sentAddresses, withAddresses } from './addresses.js';
import { CHARGE } from './products.js';
import { documentText, productsOf, cleanDocItems, checkOneRate, goodsOf, applyStockDeduction } from './salesItems.js';
import { returnableQty } from './salesReturns.js';

// The number belongs to the financial year of the invoice date: a March invoice typed in April stays in the old year.
export function nextInvoiceNo(date) {
  const prefix = financialYearly('PSBPL', date);
  return nextDocNo('invoices', 'invoice_no', prefix, 117, 2, prefix === 'PSBPL/26-27/' ? 5 : 0); // 1 to 5 of 2026-27 were written outside the ERP
}

export function invoiceDisplayStatus(inv, today = dateOffset(0)) {
  if ((inv.status === 'Unpaid' || inv.status === 'Partially paid') && inv.due_date < today) return 'Overdue';
  return inv.status;
}

/** Tonnes of goods on an invoice; HCl (kg) and water (L) are not tonnes. */
export const invoiceMt = (id) => row(
  'SELECT COALESCE(SUM(i.qty), 0) AS q FROM invoice_items i JOIN products p ON p.id = i.product_id WHERE i.invoice_id = ? AND p.tank_category != ?', [id, CHARGE]).q;

export function getInvoice(id) {
  const invoice = row(
    `SELECT i.*, c.name AS customer_name, o.so_no
       FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN sales_orders o ON o.id = i.so_id
      WHERE i.id = ?`,
    [Number(id)]
  );
  if (!invoice) return null;
  const dcId = invoice.dc_id || invoice.for_dc_id;
  return {
    ...withAddresses(invoice),
    qty_mt: invoiceMt(invoice.id),
    balance: round2(invoice.total - invoice.amount_paid),
    display_status: invoiceDisplayStatus(invoice),
    items: rows('SELECT i.*, p.unit FROM invoice_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.invoice_id = ? ORDER BY i.id', [invoice.id]),
    payments: rows('SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date, id', [invoice.id]),
    dc_no: dcId ? (row('SELECT dc_no FROM delivery_challans WHERE id = ?', [dcId]) || {}).dc_no : null,
    returnable: returnableQty(invoice.id),
    credit_notes: rows('SELECT cn_no, total, cn_date FROM credit_notes WHERE invoice_id = ? ORDER BY id', [invoice.id])
  };
}

export function getPayments() {
  return rows(
    `SELECT p.*, i.invoice_no, i.customer_id, c.name AS customer_name FROM payments p
       JOIN invoices i ON i.id = p.invoice_id LEFT JOIN customers c ON c.id = i.customer_id
      ORDER BY p.payment_date DESC, p.id DESC`
  );
}

// Bill to and ship to: what the form sent, or else those of the challan or invoice it follows, or else the customer's.
export function insertInvoiceRow(payload, { deductStock, source }) {
  const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
  if (!customer) throw new Error('Select a customer for this invoice.');
  const items = cleanDocItems(payload.items, { charges: true });
  const { vehicleNo, notes } = documentText(payload);
  const products = productsOf(items);

  if (deductStock) applyStockDeduction(items, products);

  const addresses = payload.billTo || payload.shipTo ? sentAddresses(payload) : source ? withAddresses(source) : customerAddresses(customer);
  const totals = computeTotals(items, addresses.bill_to.state);
  const invoiceNo = nextInvoiceNo(payload.invoiceDate);
  run(
    `INSERT INTO invoices (invoice_no, customer_id, so_id, invoice_date, due_date, status, subtotal, cgst, sgst, igst,
      total, amount_paid, vehicle_no, notes, bill_to, ship_to, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      invoiceNo, customer.id, payload.soId || null, payload.invoiceDate, payload.dueDate,
      payload.status, totals.subtotal, totals.cgst, totals.sgst, totals.igst, totals.total,
      Number(payload.amountPaid) || 0, vehicleNo, notes,
      JSON.stringify(addresses.bill_to), JSON.stringify(addresses.ship_to), payload.createdAt || nowStamp()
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

export function createInvoice(payload) {
  return transaction(() => {
    checkDate(payload.invoiceDate, 'invoice date');
    checkDate(payload.dueDate, 'due date');
    if (payload.dueDate < payload.invoiceDate) throw new Error('Due date cannot be before the invoice date.');
    if (payload.dueDate > addDays(payload.invoiceDate, 366)) throw new Error('The due date can be at most one year after the invoice date.');
    if (payload.issue) checkPastDate(payload.invoiceDate, 'date of an issued invoice');
    let dc = null;
    let items = payload.items;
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
      // HCl and water can be billed with the goods.
      const goods = new Set(goodsOf(sent).map((s) => Number(s.productId)));
      items.push(...sent.filter((s) => !goods.has(Number(s.productId))));
    }
    items = cleanDocItems(items, { charges: true });
    checkOneRate(items);
    // An extra bill for a truck that already left: only items such as HCl and water, because its goods are on the challan.
    const truck = payload.forDcId ? row('SELECT * FROM delivery_challans WHERE id = ?', [Number(payload.forDcId)]) : null;
    if (payload.forDcId) {
      if (!truck || !['Dispatched', 'Delivered', 'Invoiced'].includes(truck.status)) throw new Error('That truck has not been dispatched.');
      if (truck.customer_id !== Number(payload.customerId)) throw new Error('The invoice customer must match the delivery challan.');
      if (dc || goodsOf(items).length) throw new Error(`Only items that are not goods from the tanks, such as HCl and water, can be on an extra bill for ${truck.dc_no}. Bill its goods with "Convert to invoice" on the challan.`);
    }
    // Two bills for one truck start with the same addresses, so they carry the same GST.
    const goodsBill = truck && row('SELECT * FROM invoices WHERE dc_id = ?', [truck.id]);
    const issue = Boolean(payload.issue);
    // Goods on a delivery challan already left the tank when the challan was dispatched.
    // A challan from before sales orders were removed passes its order number on.
    const result = insertInvoiceRow({ ...payload, items, soId: dc?.so_id, status: issue ? 'Unpaid' : 'Draft' }, { deductStock: issue && !dc, source: dc || goodsBill || truck });
    if (dc) {
      run('UPDATE invoices SET dc_id = ? WHERE id = ?', [dc.id, result.invoiceId]);
      run("UPDATE delivery_challans SET status = 'Invoiced' WHERE id = ?", [dc.id]);
    }
    if (truck) run('UPDATE invoices SET for_dc_id = ? WHERE id = ?', [truck.id, result.invoiceId]);
    return result;
  });
}

/** Changes bill to and ship to of a draft, and works out its GST again. The customer, who owes the money, stays the same. */
export function setInvoiceAddresses(id, payload) {
  return transaction(() => {
    const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(id)]);
    if (!inv) throw new Error('Invoice not found.');
    if (inv.status !== 'Draft') throw new Error(`${inv.invoice_no} is issued, so its addresses can no longer be changed.`);
    const { bill_to: billTo, ship_to: shipTo } = sentAddresses(payload);
    const totals = computeTotals(rows('SELECT qty, rate FROM invoice_items WHERE invoice_id = ?', [inv.id]), billTo.state);
    run('UPDATE invoices SET bill_to = ?, ship_to = ?, subtotal = ?, cgst = ?, sgst = ?, igst = ?, total = ? WHERE id = ?',
      [JSON.stringify(billTo), JSON.stringify(shipTo), totals.subtotal, totals.cgst, totals.sgst, totals.igst, totals.total, inv.id]);
    return { ok: true, totals };
  });
}

export function issueInvoice(id) {
  return transaction(() => {
    const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(id)]);
    if (!inv || inv.status !== 'Draft') throw new Error('Only draft invoices can be issued.');
    checkPastDate(inv.invoice_date, 'date of an issued invoice');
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
    if (payload.date) checkPastDate(payload.date, 'payment date');
    const mode = payload.mode || PAYMENT_MODES[0];
    if (!PAYMENT_MODES.includes(mode)) throw new Error('Choose how the payment was made.');
    if (amount > balance) throw new Error(`Payment exceeds the balance due (₹ ${balance.toLocaleString('en-IN')}).`);
    run('INSERT INTO payments (invoice_id, payment_date, amount, mode, reference) VALUES (?,?,?,?,?)',
      [inv.id, payload.date || dateOffset(0), amount, mode, fieldText(payload.reference, 'The reference', 60)]);
    const paid = round2(inv.amount_paid + amount);
    run('UPDATE invoices SET amount_paid = ?, status = ? WHERE id = ?', [paid, paid >= inv.total ? 'Paid' : 'Partially paid', inv.id]);
    return { ok: true };
  });
}
