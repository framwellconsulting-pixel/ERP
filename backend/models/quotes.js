// Quotes (estimates).
import { rows, row, run, transaction } from '../storage/db.js';
import { dateOffset, nowStamp, nextDocNo, yearly, checkDate, lineAmount, computeTotals } from './common.js';
import { itemsWithProduct, cleanDocItems, checkOneRate } from './salesItems.js';
import { saveSalesOrder } from './salesOrders.js';

export function getQuotes(today = dateOffset(0)) {
  return rows(
    `SELECT q.*, c.name AS customer_name, c.state AS customer_state FROM quotes q
       LEFT JOIN customers c ON c.id = q.customer_id ORDER BY q.id DESC`
  ).map((q) => ({
    ...q,
    items: itemsWithProduct('quote_items', 'quote_id', q.id),
    display_status: ['Draft', 'Sent'].includes(q.status) && q.expiry_date && q.expiry_date < today ? 'Expired' : q.status
  }));
}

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
