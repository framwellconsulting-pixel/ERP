// Sales orders, and what is left to deliver on them.
import { rows, row, run, transaction } from '../storage/db.js';
import { nowStamp, nextDocNo, yearly, checkDate, round2, round3, qtyText, lineAmount, computeTotals } from './common.js';
import { cleanDocItems, checkOneRate } from './salesItems.js';

export const SO_OPEN = ['Draft', 'Confirmed', 'Partially invoiced'];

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
export function checkSoRemaining(so, items) {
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

export function refreshSoStatus(soId) {
  const so = row('SELECT * FROM sales_orders WHERE id = ?', [soId]);
  if (!so || !SO_OPEN.includes(so.status)) return;
  const progress = soRemaining(soId);
  const openChallans = row("SELECT COUNT(*) AS c FROM delivery_challans WHERE so_id = ? AND status IN ('Draft', 'Dispatched', 'Delivered')", [soId]).c;
  const anyInvoiced = progress.some((p) => p.invoiced > 0);
  const fullyInvoiced = progress.every((p) => p.remaining <= 1e-9) && openChallans === 0;
  if (fullyInvoiced) run("UPDATE sales_orders SET status = 'Invoiced' WHERE id = ?", [soId]);
  else if (anyInvoiced) run("UPDATE sales_orders SET status = 'Partially invoiced' WHERE id = ?", [soId]);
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
