// Figures for the Overview page, the dashboard widgets and the Inventory page.
import { rows, row } from '../storage/db.js';
import { dateOffset, MATERIALS, ownQty, round2, round3 } from './common.js';
import { availableStock, qcReservedMt, otherBitumenMt } from './stock.js';
import { beingCorrected } from './corrections.js';
import { getPurchaseOrders } from './purchaseOrders.js';
import { getSalesContext, salesSummary } from './sales.js';
import { getQcRequests, qcPendingCounts } from './qc.js';
import { RECEIPT_COLUMNS } from './receipts.js';

export function getDashboardData(range) {
  const tanks = rows('SELECT * FROM tanks ORDER BY id');
  const stats = {};
  rows('SELECT * FROM summary_stats').forEach((item) => { stats[item.key] = item.value; });
  const batches = rows("SELECT * FROM production_batches WHERE status != 'Draft' ORDER BY created_at DESC, id DESC")
    .map((batch) => {
      const additives = row(
        "SELECT COALESCE(SUM(qty), 0) AS total_kg FROM batch_materials WHERE batch_id = ? AND unit = 'kg'",
        [batch.id]
      );
      const other = otherBitumenMt(batch.id);
      return { ...batch, bitumen_qty_mt: round3((batch.bitumen_qty_mt || 0) + other), additives_kg: round3(additives.total_kg - other * 1000) };
    });

  const dayCount = range === 'today' ? 1 : range === '7days' ? 7 : 30;
  const since = dateOffset(-(dayCount - 1));
  const filteredBatches = batches.filter((batch) => batch.created_at.slice(0, 10) >= since);
  // Drafts are batches an operator is still entering: the line is running them now.
  const drafts = rows("SELECT * FROM production_batches WHERE status = 'Draft' AND reopened_by IS NULL ORDER BY id DESC");

  // The trend comes from the batches themselves. Production counts only output QC has passed;
  // bitumen consumed counts every submitted batch, because the bitumen is used whatever QC decides.
  const byDay = {};
  batches.forEach((batch) => {
    const day = batch.created_at.slice(0, 10);
    const m = byDay[day] || (byDay[day] = { production_mt: 0, bitumen_consumed_mt: 0 });
    if (batch.status === 'Done') m.production_mt += batch.finished_qty_mt || 0;
    m.bitumen_consumed_mt += batch.bitumen_qty_mt || 0;
  });
  const metrics = [];
  for (let i = 29; i >= 0; i -= 1) {
    const day = dateOffset(-i);
    const m = byDay[day] || { production_mt: 0, bitumen_consumed_mt: 0 };
    metrics.push({ metric_date: day, production_mt: round2(m.production_mt), bitumen_consumed_mt: round2(m.bitumen_consumed_mt) });
  }

  // Batches QC rejected in the last two days, by the day of the decision (it can come days after production).
  const qcFails = rows(
    `SELECT b.* FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
      WHERE q.kind = 'production' AND q.status = 'Rejected' AND substr(q.decided_at, 1, 10) >= ? ORDER BY q.decided_at DESC`,
    [dateOffset(-2)]
  );

  return {
    tanks,
    stats,
    batches,
    filteredBatches,
    drafts,
    correcting: beingCorrected(),
    qcFails,
    sales: salesSummary(),
    metrics
  };
}

// Quantities only: this page is for the people who handle the material, so it carries no prices.
export function getInventory() {
  const pending = getQcRequests();
  const waitingPurchase = pending.purchase.filter((r) => r.status === 'Pending');
  const waitingBatches = pending.production.filter((r) => r.status === 'Pending' && !r.stock_posted);
  const tanks = rows('SELECT * FROM tanks ORDER BY id').map((t) => ({ ...t, under_qc_mt: qcReservedMt(t.id) }));
  const materials = MATERIALS.filter((m) => m.purchasable).map((m) => ({
    material: m.name,
    unit: m.unit,
    available: availableStock(m.name),
    underQc: round2(waitingPurchase.filter((r) => r.material === m.name).reduce((s, r) => s + r.qty, 0))
  }));
  const lots = rows(
    `SELECT l.lot_no, l.material, l.received_qty, l.remaining_qty, l.unit, l.received_at, l.qc_status,
            t.name AS tank_name, s.name AS supplier_name
       FROM raw_material_lots l LEFT JOIN tanks t ON t.id = l.tank_id LEFT JOIN suppliers s ON s.id = l.supplier_id
      ORDER BY l.received_at DESC, l.id DESC`
  );
  return { tanks, materials, lots, waitingReceipts: waitingPurchase.length, waitingBatches: waitingBatches.length };
}

export function getWidgetData() {
  const today = dateOffset(0);
  const base = getDashboardData('30days');
  const sales = getSalesContext();
  const issued = sales.invoices.filter((inv) => inv.status !== 'Draft');
  const monthStart = today.slice(0, 8) + '01';
  const since30 = dateOffset(-29);

  const salesByProduct = {};
  issued.filter((inv) => inv.invoice_date >= since30).forEach((inv) => {
    rows('SELECT i.qty, i.amount, p.grade FROM invoice_items i JOIN products p ON p.id = i.product_id WHERE invoice_id = ?', [inv.id])
      .forEach((it) => { salesByProduct[it.grade] = (salesByProduct[it.grade] || 0) + it.amount; });
  });

  const aging = [
    { label: 'Not yet due', value: 0 }, { label: '1–15 days', value: 0 }, { label: '16–30 days', value: 0 },
    { label: '31–45 days', value: 0 }, { label: 'Over 45 days', value: 0 }
  ];
  issued.filter((inv) => inv.balance > 0).forEach((inv) => {
    const days = Math.round((new Date(today) - new Date(inv.due_date)) / 86400000);
    const idx = days <= 0 ? 0 : days <= 15 ? 1 : days <= 30 ? 2 : days <= 45 ? 3 : 4;
    aging[idx].value += inv.balance;
  });

  const purchaseOrders = getPurchaseOrders();
  const openPos = purchaseOrders.filter((po) => ['Open', 'Partially received'].includes(po.status));

  const spendByMaterial = {};
  rows("SELECT * FROM goods_receipts WHERE status = 'Confirmed' AND qc_result = 'Accepted' AND substr(created_at, 1, 10) >= ?", [since30])
    .forEach((g) => {
      spendByMaterial[g.material] = (spendByMaterial[g.material] || 0) + ownQty(g.material, g.net_mt) * g.landed_cost_per_unit;
    });

  return {
    ...base,
    qc: qcPendingCounts(),
    todayBatches: base.batches.filter((b) => b.created_at.slice(0, 10) === today),
    sales: {
      ...salesSummary(),
      monthSales: round2(issued.filter((inv) => inv.invoice_date >= monthStart).reduce((s, inv) => s + inv.subtotal, 0)),
      monthInvoiceCount: issued.filter((inv) => inv.invoice_date >= monthStart).length,
      byProduct: Object.entries(salesByProduct).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      aging,
      topCustomers: sales.customers.filter((c) => c.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding).slice(0, 5),
      recentInvoices: sales.invoices.slice(0, 6)
    },
    purchases: {
      openPos,
      openPoValue: round2(openPos.reduce((s, po) => s + po.open_value, 0)),
      dueThisWeek: openPos.filter((po) => po.expected_date && po.expected_date >= today && po.expected_date <= dateOffset(7)).length,
      spendByMaterial: Object.entries(spendByMaterial).map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value),
      recentReceipts: rows(`SELECT ${RECEIPT_COLUMNS}, s.name AS supplier_name FROM goods_receipts g LEFT JOIN suppliers s ON s.id = g.supplier_id ORDER BY g.id DESC LIMIT 6`)
    }
  };
}
