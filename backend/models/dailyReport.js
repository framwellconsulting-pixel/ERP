// The end-of-day report: everything that happened at the plant on one day.
import { rows } from '../storage/db.js';
import { checkDate, dateOffset, materialInfo, nowStamp, ownQty, round2, round3 } from './common.js';
import { withContainers } from './containers.js';
import { beingCorrected } from './corrections.js';
import { getSalesContext } from './sales.js';
import { otherBitumenMt } from './stock.js';

const add = (list, field) => list.reduce((s, x) => s + (x[field] || 0), 0);

export function getDailyReport(day) {
  const date = day || dateOffset(0);
  checkDate(date, 'report date');
  if (date > dateOffset(0)) throw new Error('There is no report yet for a day in the future.');

  const batches = rows(
    `SELECT id, batch_no, line, grade, operator_name, bitumen_qty_mt, finished_qty_mt, yield_pct, status FROM production_batches
      WHERE status != 'Draft' AND substr(created_at, 1, 10) = ? ORDER BY id`, [date]).map((b) => withContainers({ ...b, bitumen_qty_mt: round3((b.bitumen_qty_mt || 0) + otherBitumenMt(b.id)) }));
  const output = (status) => round3(add(batches.filter((b) => b.status === status), 'finished_qty_mt'));
  const receipts = rows(
    `SELECT g.id, g.grn_no, g.material, g.vehicle_no, g.challan_no, g.net_mt, g.qc_result, s.name AS supplier_name
       FROM goods_receipts g LEFT JOIN suppliers s ON s.id = g.supplier_id
      WHERE g.status = 'Confirmed' AND substr(g.created_at, 1, 10) = ? ORDER BY g.id`, [date]
  ).map((g) => ({ ...g, unit: materialInfo(g.material).unit, qty: ownQty(g.material, g.net_mt) }));
  const decisions = rows("SELECT kind, status FROM qc_requests WHERE status != 'Pending' AND substr(decided_at, 1, 10) = ?", [date]);
  const decided = (status) => decisions.filter((q) => q.status === status).length;

  const { purchase, production } = beingCorrected(); // not in the lists until they are sent to QC again
  const correcting = [...production, ...purchase].filter((x) => x.day === date).map((x) => x.no);

  const sales = getSalesContext();
  const trucks = sales.trucks.filter((t) => t.date === date && (t.dc_id || t.qty_mt > 0));
  const invoices = sales.invoices.filter((i) => i.invoice_date === date && i.status !== 'Draft').reverse();
  // Credit used on an invoice settles it, but no money came in.
  const payments = sales.payments.filter((p) => p.payment_date === date && p.mode !== 'Credit note').reverse();

  return {
    date,
    today: dateOffset(0),
    madeAt: nowStamp(),
    batches,
    produced: { passed: output('Done'), waiting: output('Under QC'), failed: output('QC fail'), bitumen: round3(add(batches, 'bitumen_qty_mt')) },
    qc: { approved: decided('Approved'), rejected: decided('Rejected') },
    receipts,
    correcting,
    trucks,
    dispatchedMt: round3(add(trucks, 'qty_mt')),
    invoices,
    invoiced: round2(add(invoices, 'total')),
    payments,
    received: round2(add(payments, 'amount')),
    receivables: sales.summary.receivables,
    overdue: sales.summary.overdueAmount,
    tanks: rows('SELECT * FROM tanks ORDER BY id') // as they are now: past tank levels are not kept
  };
}
