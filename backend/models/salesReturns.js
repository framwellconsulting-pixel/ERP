// Goods coming back from a customer.
import { rows, row, run, transaction } from '../storage/db.js';
import { MAX, checkNumber, checkPastDate, dateOffset, fieldText, nowStamp, nextDocNo, yearly, round2, round3, lineAmount, taxStateOf } from './common.js';
import { withAddresses } from './addresses.js';
import { tankSpace } from './stock.js';
import { itemsWithProduct } from './salesItems.js';
import { insertCreditNote } from './creditNotes.js';
import { CHARGE } from './products.js';

export function getSalesReturns() {
  return rows(
    `SELECT r.*, c.name AS customer_name, i.invoice_no, n.cn_no, n.total AS credit_total FROM sales_returns r
       LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN invoices i ON i.id = r.invoice_id
       LEFT JOIN credit_notes n ON n.id = r.credit_note_id ORDER BY r.id DESC`
  ).map((r) => ({ ...r, items: itemsWithProduct('sr_items', 'sr_id', r.id) }));
}

// Only goods can come back. HCl and water went into the batch; a wrong bill for them is corrected with a credit note.
export function returnableQty(invoiceId) {
  const invoiced = rows(
    `SELECT i.product_id, SUM(i.qty) AS qty, SUM(i.qty * i.rate) / SUM(i.qty) AS rate, MAX(i.description) AS description
       FROM invoice_items i JOIN products p ON p.id = i.product_id WHERE i.invoice_id = ? AND p.tank_category != ? GROUP BY i.product_id`,
    [invoiceId, CHARGE]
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
    const inv = row('SELECT * FROM invoices WHERE id = ?', [Number(payload.invoiceId)]);
    if (!inv || inv.status === 'Draft') throw new Error('Select an issued invoice to return goods against.');
    const limits = returnableQty(inv.id);
    const items = (payload.items || []).map((it) => ({ ...it, qty: round3(checkNumber(it.qty, 'The quantity returned', MAX.goodsMt)) })).filter((it) => it.qty > 0).map((it) => {
      const lim = limits.find((l) => l.productId === Number(it.productId));
      if (!lim) throw new Error('A returned product is not on this invoice.');
      if (it.qty > lim.returnable + 1e-9) throw new Error(`Only ${lim.returnable} MT of ${lim.description} can still be returned.`);
      return { productId: lim.productId, qty: it.qty, rate: lim.rate };
    });
    if (!items.length) throw new Error('Enter a return quantity for at least one product.');

    // Credit notes, for example for a rate difference, may have given part of the money back already.
    const left = round2(inv.subtotal - row('SELECT COALESCE(SUM(subtotal), 0) AS s FROM credit_notes WHERE invoice_id = ?', [inv.id]).s);
    if (!(left > 0)) throw new Error(`${inv.invoice_no} has already been credited in full.`);
    const isMore = items.reduce((s, it) => s + lineAmount(it), 0) > left;

    const restock = Boolean(payload.restock);
    if (restock) {
      const byCat = {};
      items.forEach((it) => {
        const cat = row('SELECT tank_category FROM products WHERE id = ?', [it.productId]).tank_category;
        byCat[cat] = (byCat[cat] || 0) + it.qty;
      });
      Object.entries(byCat).forEach(([cat, qty]) => {
        // Into the tank with the most free space first; the rest into the next one.
        const tanks = rows('SELECT * FROM tanks WHERE category = ? ORDER BY id', [cat]).map((t) => ({ ...t, free: Math.max(0, tankSpace(t).free) })).sort((a, b) => b.free - a.free);
        if (!tanks.length || tanks.reduce((s, t) => s + t.free, 0) + 1e-9 < qty) {
          throw new Error(`Not enough free space in the ${tanks.length ? tanks.map((t) => t.name).join(' and ') : 'storage tank'} to take the return back.`);
        }
        let left = qty;
        tanks.forEach((tank, i) => {
          const put = i === tanks.length - 1 ? left : Math.min(left, tank.free);
          if (put > 0) run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [put, tank.id]);
          left -= put;
        });
      });
    }

    const date = payload.date || dateOffset(0);
    checkPastDate(date, 'return date');
    if (date < inv.invoice_date) throw new Error(`The return date cannot be before the date of ${inv.invoice_no}.`);
    const reason = fieldText(payload.reason, 'The reason', 160);
    const srNo = nextDocNo('sales_returns', 'sr_no', yearly('SR'), 5);
    run('INSERT INTO sales_returns (sr_no, invoice_id, customer_id, return_date, reason, restocked, created_at) VALUES (?,?,?,?,?,?,?)',
      [srNo, inv.id, inv.customer_id, date, reason, restock ? 1 : 0, payload.createdAt || nowStamp()]);
    const srId = row('SELECT last_insert_rowid() AS id').id;
    items.forEach((it) => run('INSERT INTO sr_items (sr_id, product_id, qty, rate, amount) VALUES (?,?,?,?,?)',
      [srId, it.productId, it.qty, it.rate, lineAmount(it)]));
    const cn = insertCreditNote({
      customerId: inv.customer_id, invoiceId: inv.id, srId, date,
      reason: `Sales return ${srNo}${reason ? ': ' + reason : ''}`,
      items: isMore ? [{ qty: 1, rate: left }] : items, taxState: taxStateOf(withAddresses(inv)), createdAt: payload.createdAt
    });
    run('UPDATE sales_returns SET credit_note_id = ? WHERE id = ?', [cn.cnId, srId]);
    return { srId, srNo, cnId: cn.cnId, cnNo: cn.cnNo, creditTotal: cn.totals.total };
  };
  return seeded ? work() : transaction(work);
}
