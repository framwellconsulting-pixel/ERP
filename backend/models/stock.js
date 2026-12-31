// Stock on hand, rates, lots and tank space.
import { rows, row } from '../storage/db.js';
import { BITUMEN, BITUMEN_NAMES, QC_TAG, materialInfo, round2, tankText } from './common.js';

// Landed rate (freight and tax included) of the newest accepted lot: for costing only.
export function latestRate(material) {
  const lot = row(
    "SELECT landed_rate FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted' ORDER BY received_at DESC, id DESC LIMIT 1",
    [material]
  );
  return lot ? lot.landed_rate : materialInfo(material).defaultRate;
}

// What the supplier last charged, before freight and tax: the rate to suggest on orders and receipts.
// Suggesting the landed rate would add freight and tax a second time.
export function latestPurchaseRate(material) {
  const grn = row(
    `SELECT rate FROM goods_receipts WHERE LOWER(material) = LOWER(?) AND status = 'Confirmed' AND qc_result = 'Accepted' AND rate > 0
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [material]
  );
  return round2(grn ? grn.rate : materialInfo(material).defaultRate);
}

export function availableStock(material) {
  if (material.toLowerCase() === BITUMEN.toLowerCase()) {
    return row("SELECT COALESCE(SUM(current_mt), 0) AS q FROM tanks WHERE category = 'bitumen'").q;
  }
  return row(
    "SELECT COALESCE(SUM(remaining_qty), 0) AS q FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted'",
    [material]
  ).q;
}

// Tank space booked for items waiting for QC: they are not in the tank or in stock yet, but there must be room if QC approves.
export function qcReservedMt(tankId) {
  const grn = row(
    `SELECT COALESCE(SUM(g.net_mt), 0) AS q FROM qc_requests q JOIN goods_receipts g ON g.id = q.ref_id
      WHERE q.kind = 'purchase' AND q.status = 'Pending' AND q.stock_posted = 0 AND g.tank_id = ?`, [Number(tankId)]).q;
  const batch = row(
    `SELECT COALESCE(SUM(b.finished_qty_mt), 0) AS q FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
      WHERE q.kind = 'production' AND q.status = 'Pending' AND q.stock_posted = 0 AND b.output_tank_id = ?`, [Number(tankId)]).q;
  return grn + batch;
}

export function tankSpace(tank) {
  const reserved = qcReservedMt(tank.id);
  return { category: tank.category, reserved, free: tank.capacity_mt - tank.current_mt - reserved };
}

export function spaceError(space, needed, what) {
  const reservedNote = space.reserved > 1e-9 ? ` (${tankText(space, space.reserved)} is held for items waiting for QC)` : '';
  return new Error(`${what} has only ${tankText(space, Math.max(0, space.free))} free${reservedNote}; ${tankText(space, needed, 2)} is needed.`);
}

/** The tank a receipt of this material goes into: the one with the most free space, or null if there is no such tank. */
export function receivingTank(material) {
  return rows('SELECT * FROM tanks WHERE category = ? ORDER BY id', [materialInfo(material).tank || 'chemical'])
    .map((t) => ({ ...t, ...tankSpace(t) })).sort((a, b) => b.free - a.free)[0] || null;
}

// ownQty() in SQL, for goods receipts (alias g).
const OWN_QTY_SQL = `CASE WHEN g.material IN (${BITUMEN_NAMES.map((name) => `'${name}'`)}) THEN g.net_mt ELSE g.net_mt * 1000 END`;

// Spot receipts (no PO) waiting for QC: incoming material the planner must not order again.
export function underQcSpotQty(material) {
  return row(
    `SELECT COALESCE(SUM(${OWN_QTY_SQL}), 0) AS q
       FROM goods_receipts g WHERE LOWER(g.material) = LOWER(?) AND g.status = 'Confirmed' AND g.qc_result = ? AND g.po_item_id IS NULL`,
    [material, QC_TAG]
  ).q;
}

// Quantity of a purchase order line (alias i) that has arrived and is waiting for QC.
export const UNDER_QC_SQL = `(SELECT COALESCE(SUM(${OWN_QTY_SQL}), 0)
               FROM goods_receipts g WHERE g.po_item_id = i.id AND g.status = 'Confirmed' AND g.qc_result = 'Under QC') AS under_qc_qty`;

// Still to come on purchase orders. A line counts as complete at 98%, as on the PO itself; material
// already here and under QC is on its way in even when it is more than was ordered.
export function onOrderQty(material) {
  return rows(
    `SELECT i.*, p.status AS po_status, ${UNDER_QC_SQL} FROM po_items i JOIN purchase_orders p ON p.id = i.po_id
      WHERE LOWER(i.material) = LOWER(?) AND p.status != 'Cancelled'`,
    [material]
  ).reduce((s, i) => s + Math.max(poPending(i), i.under_qc_qty), 0);
}

// A second bitumen, such as VG30, is entered as a material in kg. In every sum it is bitumen, not an additive.
export const otherBitumenMt = (batchId) => rows('SELECT material, qty FROM batch_materials WHERE batch_id = ?', [batchId])
  .filter((m) => materialInfo(m.material).tank === 'bitumen_other').reduce((s, m) => s + m.qty, 0) / 1000;

export const poPending = (item) => (item.received_qty < item.qty * 0.98 ? item.qty - item.received_qty : 0);

export function oldestLot(material, tankId) {
  const params = [material];
  let sql = `
    SELECT lot_no, landed_rate, remaining_qty, unit
    FROM raw_material_lots
    WHERE LOWER(material) = LOWER(?)
      AND remaining_qty > 1e-9
      AND qc_status = 'Accepted'`;
  if (tankId) {
    sql += ' AND tank_id = ?';
    params.push(Number(tankId));
  }
  sql += ' ORDER BY received_at ASC, id ASC LIMIT 1';
  return row(sql, params) || { lot_no: 'Auto', landed_rate: 0, remaining_qty: 0, unit: '' };
}

// Takes qty of a material from QC-accepted lots, oldest first. The lot the form showed is used first,
// and when it runs out the rest comes from the next lots, as it does in a real tank. Null if short.
export function fifoDraw(material, qty, { tankId = null, preferredLot = null } = {}) {
  const params = [material];
  let sql = `SELECT * FROM raw_material_lots WHERE LOWER(material) = LOWER(?) AND qc_status = 'Accepted' AND remaining_qty > 1e-9`;
  if (tankId) {
    sql += ' AND tank_id = ?';
    params.push(Number(tankId));
  }
  const lots = rows(`${sql} ORDER BY received_at ASC, id ASC`, params);
  const first = lots.findIndex((lot) => lot.lot_no === preferredLot);
  if (first > 0) lots.unshift(lots.splice(first, 1)[0]);
  let left = Number(qty) || 0;
  const draws = [];
  for (const lot of lots) {
    if (left <= 1e-9) break;
    const take = Math.min(left, lot.remaining_qty);
    draws.push({ lot, take });
    left -= take;
  }
  return { draws, short: Math.max(0, left), available: lots.reduce((s, lot) => s + lot.remaining_qty, 0) };
}
