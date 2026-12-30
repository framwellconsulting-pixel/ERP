// Subscriptions: a fixed quantity billed on a repeating schedule.
import { rows, row, run, transaction } from '../storage/db.js';
import { MAX, checkDate, checkNumber, computeTotals, fieldText, nextDocNo, nowStamp, round2, round3 } from './common.js';
import { insertInvoiceRow } from './invoices.js';
import { isProduct } from './products.js';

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

export function getSubscriptions() {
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
    if (!isProduct(payload.productId)) throw new Error('Select a product.');
    const qty = round3(checkNumber(payload.qty, 'The quantity', MAX.goodsMt));
    const rate = round2(checkNumber(payload.rate, 'The rate', MAX.rate));
    if (!(qty > 0)) throw new Error('Quantity per billing must be more than 0 MT.');
    if (!(rate > 0)) throw new Error('Rate must be more than ₹ 0.');
    if (!Object.hasOwn(SUB_FREQUENCIES, payload.frequency || '')) throw new Error('Choose how often to bill: weekly, monthly or quarterly.');
    checkDate(payload.startDate, 'start date');
    if (payload.endDate) checkDate(payload.endDate, 'end date');
    if (payload.endDate && payload.endDate < payload.startDate) throw new Error('End date cannot be before the start date.');
    const subNo = nextDocNo('subscriptions', 'sub_no', 'SUB-', 0, 5);
    run(`INSERT INTO subscriptions (sub_no, customer_id, product_id, qty, rate, frequency, start_date, next_date, end_date, status, notes, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [subNo, customer.id, Number(payload.productId), qty, rate, payload.frequency, payload.startDate, payload.startDate,
        payload.endDate || '', 'Active', fieldText(payload.notes, 'The notes', 300), payload.createdAt || nowStamp()]);
    return { subscriptionId: row('SELECT last_insert_rowid() AS id').id, subNo };
  });
}

export function setSubscriptionStatus(id, status) {
  return transaction(() => {
    const sub = row('SELECT * FROM subscriptions WHERE id = ?', [Number(id)]);
    if (!sub) throw new Error('Subscription not found.');
    const allowed = { Paused: ['Active'], Active: ['Paused'], Cancelled: ['Active', 'Paused'] };
    if (!Object.hasOwn(allowed, status || '')) throw new Error('Unknown subscription status.');
    if (!allowed[status].includes(sub.status)) throw new Error(`Cannot change ${sub.sub_no} from ${sub.status.toLowerCase()} to ${status.toLowerCase()}.`);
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
