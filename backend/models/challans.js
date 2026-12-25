// Delivery challans: goods leaving the plant.
import { rows, row, run, transaction } from '../storage/db.js';
import { dateOffset, nowStamp, nextDocNo, yearly, checkDate, round2, lineAmount } from './common.js';
import { productsOf, itemsWithProduct, cleanDocItems, checkOneRate, applyStockDeduction } from './salesItems.js';
import { SO_OPEN, checkSoRemaining, refreshSoStatus } from './salesOrders.js';

export function getChallans() {
  return rows(
    `SELECT d.*, c.name AS customer_name, c.state AS customer_state, o.so_no, i.invoice_no FROM delivery_challans d
       LEFT JOIN customers c ON c.id = d.customer_id LEFT JOIN sales_orders o ON o.id = d.so_id
       LEFT JOIN invoices i ON i.dc_id = d.id ORDER BY d.id DESC`
  ).map((d) => ({ ...d, items: itemsWithProduct('dc_items', 'dc_id', d.id) }));
}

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
