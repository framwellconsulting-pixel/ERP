// Delivery challans: goods leaving the plant.
import { rows, row, run, transaction } from '../storage/db.js';
import { dateOffset, nowStamp, nextDocNo, yearly, checkDate, fieldText, round2, lineAmount } from './common.js';
import { customerAddresses, sentAddresses, withAddresses } from './addresses.js';
import { documentText, productsOf, itemsWithProduct, cleanDocItems, checkOneRate, applyStockDeduction } from './salesItems.js';

// so_no: challans from before sales orders were removed still show their order number.
export function getChallans() {
  return rows(
    `SELECT d.*, c.name AS customer_name, o.so_no, i.invoice_no, i.status AS invoice_status FROM delivery_challans d
       LEFT JOIN customers c ON c.id = d.customer_id LEFT JOIN sales_orders o ON o.id = d.so_id
       LEFT JOIN invoices i ON i.dc_id = d.id ORDER BY d.id DESC`
  ).map((d) => ({ ...withAddresses(d), items: itemsWithProduct('dc_items', 'dc_id', d.id) }));
}

function insertChallanRow(payload, { deductStock }) {
  const customer = row('SELECT * FROM customers WHERE id = ?', [Number(payload.customerId)]);
  if (!customer) throw new Error('Select a customer for this delivery challan.');
  const items = cleanDocItems(payload.items);
  const { vehicleNo, driver, notes } = documentText(payload);
  checkOneRate(items);
  const { bill_to: billTo, ship_to: shipTo } = payload.billTo || payload.shipTo ? sentAddresses(payload) : customerAddresses(customer);
  if (deductStock) applyStockDeduction(items, productsOf(items));
  const dcNo = nextDocNo('delivery_challans', 'dc_no', yearly('DC'), 50);
  const total = round2(items.reduce((s, it) => s + lineAmount(it), 0));
  run(`INSERT INTO delivery_challans (dc_no, customer_id, dc_date, vehicle_no, driver, status, notes, total, bill_to, ship_to, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [dcNo, customer.id, payload.dcDate, vehicleNo, driver,
      payload.status, notes, total, JSON.stringify(billTo), JSON.stringify(shipTo), payload.createdAt || nowStamp()]);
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
      const vehicle = fieldText(vehicleNo || dc.vehicle_no, 'The vehicle number', 30);
      if (!vehicle) throw new Error('Enter the vehicle / tanker number before dispatching.');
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
    return { ok: true };
  });
}

/** Changes bill to and ship to until the challan is invoiced. The customer, who owes the money, stays the same. */
export function setChallanAddresses(id, payload) {
  return transaction(() => {
    const dc = row('SELECT * FROM delivery_challans WHERE id = ?', [Number(id)]);
    if (!dc) throw new Error('Delivery challan not found.');
    if (!['Draft', 'Dispatched', 'Delivered'].includes(dc.status)) throw new Error(`${dc.dc_no} is ${dc.status.toLowerCase()}, so its addresses can no longer be changed.`);
    const { bill_to: billTo, ship_to: shipTo } = sentAddresses(payload);
    run('UPDATE delivery_challans SET bill_to = ?, ship_to = ? WHERE id = ?', [JSON.stringify(billTo), JSON.stringify(shipTo), dc.id]);
    return { ok: true };
  });
}
