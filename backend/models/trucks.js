// One line per truck: what it carried, what was billed for it, and what is paid.
import { rows } from '../storage/db.js';
import { round2 } from './common.js';
import { CHARGE } from './products.js';

const LEFT_THE_PLANT = ['Dispatched', 'Delivered', 'Invoiced'];

// A truck counts as billed once the invoice for its goods is issued, whatever was billed for HCl and water.
function moneyOf(invoices, goodsInvoice) {
  const issued = invoices.filter((i) => i.status !== 'Draft');
  const add = (field) => round2(issued.reduce((s, i) => s + i[field], 0));
  const balance = add('balance');
  let status = 'Not billed';
  if (goodsInvoice && goodsInvoice.status !== 'Draft') {
    if (issued.some((i) => i.display_status === 'Overdue')) status = 'Overdue';
    else if (balance <= 0) status = 'Paid';
    else status = add('amount_paid') > 0 ? 'Partially paid' : 'Unpaid';
  }
  return {
    invoices: invoices.map((i) => ({ id: i.id, invoice_no: i.invoice_no, status: i.status })).reverse(),
    billed: add('total'), paid: add('amount_paid'), balance, status
  };
}

// challans and invoices as getSalesContext() lists them. A truck is a challan that left the plant, with the invoice
// for its goods and any extra invoice for HCl and water; or an issued invoice that has no challan.
export function getTrucks(challans, invoices) {
  const byChallan = {};
  invoices.forEach((i) => {
    const dcId = i.dc_id || i.for_dc_id;
    if (dcId) (byChallan[dcId] || (byChallan[dcId] = [])).push(i);
  });
  const onChallans = challans.filter((d) => LEFT_THE_PLANT.includes(d.status)).map((d) => ({
    key: `dc${d.id}`, dc_id: d.id, dc_no: d.dc_no, date: d.dc_date, vehicle_no: d.vehicle_no, driver: d.driver, customer_name: d.customer_name,
    qty_mt: d.items.reduce((s, it) => s + it.qty, 0), grades: [...new Set(d.items.map((it) => it.grade))].join(', '),
    ...moneyOf(byChallan[d.id] || [], (byChallan[d.id] || []).find((i) => i.dc_id))
  }));

  const grades = {};
  rows(`SELECT i.invoice_id, p.grade FROM invoice_items i JOIN products p ON p.id = i.product_id WHERE p.tank_category != ? GROUP BY i.invoice_id, p.id`, [CHARGE])
    .forEach((it) => { (grades[it.invoice_id] || (grades[it.invoice_id] = [])).push(it.grade); });
  const direct = invoices.filter((i) => i.status !== 'Draft' && !i.dc_id && !i.for_dc_id).map((i) => ({
    key: `inv${i.id}`, dc_id: null, dc_no: null, date: i.invoice_date, vehicle_no: i.vehicle_no, driver: '', customer_name: i.customer_name,
    qty_mt: i.qty_mt, grades: (grades[i.id] || []).join(', '), ...moneyOf([i], i)
  }));
  return [...onChallans, ...direct].sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key, 'en', { numeric: true }));
}
