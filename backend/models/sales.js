// Everything the Sales page shows, and the sales totals.
import { rows } from '../storage/db.js';
import { dateOffset, nextDocNo, yearly, COMPANY_STATE, round2, computeTotals } from './common.js';
import { soRemaining } from './salesOrders.js';
import { getQuotes } from './quotes.js';
import { getChallans } from './challans.js';
import { invoiceDisplayStatus, invoiceMt, getPayments } from './invoices.js';
import { getCreditNotes } from './creditNotes.js';
import { getSalesReturns } from './salesReturns.js';
import { getSubscriptions } from './subscriptions.js';
import { CHARGE, getChargeItems, getProducts } from './products.js';
import { getTrucks } from './trucks.js';

export function getSalesContext() {
  const today = dateOffset(0);
  const customers = rows('SELECT * FROM customers ORDER BY name');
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
    qty_mt: invoiceMt(inv.id)
  }));
  const challans = getChallans();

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
    products: getProducts(),
    charges: getChargeItems(),
    finishedStock,
    orders,
    invoices,
    summary: salesSummary(),
    nextSoNo: nextDocNo('sales_orders', 'so_no', yearly('SO'), 43),
    nextInvoiceNo: nextDocNo('invoices', 'invoice_no', yearly('INV'), 117),
    nextQuoteNo: nextDocNo('quotes', 'quote_no', yearly('QT'), 16),
    nextDcNo: nextDocNo('delivery_challans', 'dc_no', yearly('DC'), 50),
    quotes: getQuotes(today),
    challans,
    trucks: getTrucks(challans, invoices),
    returns: getSalesReturns(),
    creditNotes: getCreditNotes(),
    payments: getPayments(),
    subscriptions: getSubscriptions(),
    nextSubNo: nextDocNo('subscriptions', 'sub_no', 'SUB-', 0, 5)
  };
}

export function salesSummary() {
  const today = dateOffset(0);
  const open = rows("SELECT * FROM invoices WHERE status IN ('Unpaid', 'Partially paid')");
  // What physically left today: dispatched challans, plus invoices issued without a challan.
  const loads = rows(`SELECT 'dc' || d.id AS load, i.qty FROM delivery_challans d JOIN dc_items i ON i.dc_id = d.id
      WHERE d.status IN ('Dispatched', 'Delivered', 'Invoiced') AND d.dc_date = ?
    UNION ALL
    SELECT 'inv' || v.id, i.qty FROM invoices v JOIN invoice_items i ON i.invoice_id = v.id JOIN products p ON p.id = i.product_id
      WHERE v.status != 'Draft' AND v.dc_id IS NULL AND p.tank_category != ? AND v.invoice_date = ?`, [today, CHARGE, today]);
  return {
    receivables: round2(open.reduce((s, inv) => s + inv.total - inv.amount_paid, 0)),
    overdueCount: open.filter((inv) => inv.due_date < today).length,
    overdueAmount: round2(open.filter((inv) => inv.due_date < today).reduce((s, inv) => s + inv.total - inv.amount_paid, 0)),
    dispatchedTodayMt: round2(loads.reduce((s, l) => s + l.qty, 0)),
    dispatchedTodayTrucks: new Set(loads.map((l) => l.load)).size
  };
}
