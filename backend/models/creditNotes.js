// Credit notes.
import { rows, row, run, transaction } from '../storage/db.js';
import { MAX, checkNumber, checkPastDate, dateOffset, fieldText, nowStamp, nextDocNo, yearly, round2, computeTotals, taxStateOf } from './common.js';
import { withAddresses } from './addresses.js';

export function getCreditNotes() {
  return rows(
    `SELECT n.*, c.name AS customer_name, i.invoice_no, r.sr_no FROM credit_notes n
       LEFT JOIN customers c ON c.id = n.customer_id LEFT JOIN invoices i ON i.id = n.invoice_id
       LEFT JOIN sales_returns r ON r.id = n.sr_id ORDER BY n.id DESC`
  ).map((n) => ({ ...n, balance: round2(n.total - n.applied_amount - n.refunded_amount) }));
}

export function insertCreditNote({ customerId, invoiceId, srId, date, reason, items, taxState, createdAt }) {
  const totals = computeTotals(items, taxState);
  const cnNo = nextDocNo('credit_notes', 'cn_no', yearly('CN'), 8);
  run(`INSERT INTO credit_notes (cn_no, customer_id, invoice_id, sr_id, cn_date, reason, subtotal, cgst, sgst, igst, total, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cnNo, customerId, invoiceId || null, srId || null, date, reason || '', totals.subtotal, totals.cgst, totals.sgst, totals.igst,
      totals.total, 'Open', createdAt || nowStamp()]);
  return { cnId: row('SELECT last_insert_rowid() AS id').id, cnNo, totals };
}

export function saveCreditNote(payload) {
  return transaction(() => {
    const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
    if (!customer) throw new Error('Select a customer.');
    const amount = round2(checkNumber(payload.amount, 'The credit amount', MAX.amount));
    if (!(amount > 0)) throw new Error('Enter the credit amount before GST.');
    if (payload.date) checkPastDate(payload.date, 'credit note date');
    const reason = fieldText(payload.reason, 'The reason', 160);
    if (!reason) throw new Error('Give a reason for the credit note (e.g. rate difference).');
    let taxState = customer.state;
    if (payload.invoiceId) {
      const inv = row('SELECT * FROM invoices WHERE id = ? AND customer_id = ?', [Number(payload.invoiceId), customer.id]);
      if (!inv) throw new Error('The referenced invoice does not belong to this customer.');
      if (inv.status === 'Draft') throw new Error(`${inv.invoice_no} is still a draft. Correct it before issuing it instead.`);
      if ((payload.date || dateOffset(0)) < inv.invoice_date) throw new Error(`The credit note date cannot be before the date of ${inv.invoice_no}.`);
      const credited = row('SELECT COALESCE(SUM(subtotal), 0) AS s FROM credit_notes WHERE invoice_id = ?', [inv.id]).s;
      const left = round2(inv.subtotal - credited);
      if (amount > left) throw new Error(`Only ₹ ${left.toLocaleString('en-IN')} before GST of ${inv.invoice_no} can still be credited.`);
      taxState = taxStateOf(withAddresses(inv));
    }
    return insertCreditNote({
      customerId: customer.id, invoiceId: payload.invoiceId, date: payload.date || dateOffset(0), reason,
      items: [{ qty: 1, rate: amount }], taxState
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
    if (date) checkPastDate(date, 'date');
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
