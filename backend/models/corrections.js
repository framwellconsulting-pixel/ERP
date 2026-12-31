// Correcting an entry that still waits for QC: the Manager or the Owner takes it back, and it is a draft again.
// reopened_by stays on the entry. On a draft it means that the entry is being corrected now.
import { rows, row, run, transaction } from '../storage/db.js';
import { BITUMEN, MANAGERS, QC_TAG } from './common.js';
import { spaceError, tankSpace } from './stock.js';

/** Refuses anyone but the Manager and the Owner on a draft that was taken back from QC. */
export function checkMayFinish(draft, no, role) {
  if (draft.reopened_by && !MANAGERS.includes(role)) {
    throw new Error(`${no} is being corrected by ${draft.reopened_by}. Only the Manager or the Owner can save or delete it.`);
  }
}

/** Entries that were taken back and not sent again. They count nowhere until then, so the screens list them. */
export function beingCorrected() {
  return {
    purchase: rows("SELECT id, grn_no AS no, material AS what, reopened_by, substr(created_at, 1, 10) AS day FROM goods_receipts WHERE status = 'Draft' AND reopened_by IS NOT NULL ORDER BY id"),
    production: rows("SELECT id, batch_no AS no, grade AS what, line, reopened_by, substr(created_at, 1, 10) AS day FROM production_batches WHERE status = 'Draft' AND reopened_by IS NOT NULL ORDER BY id")
  };
}

function takeBackRequest(kind, id, no, status, waits) {
  if (status === 'Draft') throw new Error(`${no} is already open as a draft.`);
  const request = row('SELECT * FROM qc_requests WHERE kind = ? AND ref_id = ? ORDER BY id DESC LIMIT 1', [kind, id]);
  if (!waits || request?.status !== 'Pending') throw new Error(`QC has already decided on ${no}, so it can no longer be edited.`);
  if (request.stock_posted) {
    throw new Error(`${no} was recorded before QC approval was required and its output is already in the tank, so it cannot be edited. QC has to decide on it.`);
  }
  run('DELETE FROM qc_requests WHERE id = ?', [request.id]);
  return request;
}

export function reopenReceipt(id, by) {
  return transaction(() => {
    const grn = row('SELECT * FROM goods_receipts WHERE id = ?', [Number(id)]);
    if (!grn) throw new Error('This goods receipt no longer exists.');
    const request = takeBackRequest('purchase', grn.id, grn.grn_no, grn.status, grn.qc_result === QC_TAG);
    // Its lot was never usable, so no batch can have drawn from it.
    run('DELETE FROM raw_material_lots WHERE lot_no = ? AND qc_status = ?', [grn.lot_no, QC_TAG]);
    run("UPDATE goods_receipts SET status = 'Draft', qc_result = 'Pending', tank_id = NULL, received_by = ?, reopened_by = ? WHERE id = ?",
      [request.requested_by, by, grn.id]);
    return { ok: true, id: grn.id, no: grn.grn_no };
  });
}

export function reopenBatch(id, by) {
  return transaction(() => {
    const batch = row('SELECT * FROM production_batches WHERE id = ?', [Number(id)]);
    if (!batch) throw new Error('This batch no longer exists.');
    takeBackRequest('production', batch.id, batch.batch_no, batch.status, batch.status === QC_TAG);
    const used = rows('SELECT * FROM batch_materials WHERE batch_id = ? ORDER BY id', [batch.id]);
    returnMaterial(batch, used);

    // The lots go back to what was typed: one row for each material.
    const typed = {};
    used.forEach((m) => {
      const entry = typed[m.material] || (typed[m.material] = { ...m, qty: 0, cost: 0 });
      entry.qty += m.drawn_qty ?? m.qty;
      entry.cost += m.cost;
    });
    run('DELETE FROM batch_materials WHERE batch_id = ?', [batch.id]);
    Object.values(typed).forEach((m) => run('INSERT INTO batch_materials (batch_id, material, lot_no, qty, unit, rate, cost) VALUES (?,?,?,?,?,?,?)',
      [batch.id, m.material, m.lot_no, Number(m.qty.toFixed(6)), m.unit, m.rate, m.cost]));
    run("UPDATE production_batches SET status = 'Draft', reopened_by = ? WHERE id = ?", [by, batch.id]);
    return { ok: true, id: batch.id, no: batch.batch_no, line: batch.line };
  });
}

// Every lot and its tank get back the same amount, so they still agree.
function returnMaterial(batch, used) {
  const unclear = () => new Error(`${batch.batch_no} cannot be edited: its record does not say exactly which lots its raw material came from. Let QC decide on it.`);
  const bitumen = used.filter((m) => m.material === BITUMEN);
  const total = bitumen.reduce((s, m) => s + (m.drawn_qty ?? m.qty), 0);
  if (Math.abs(total - batch.bitumen_qty_mt) > 1e-4 * (bitumen.length + 1)) throw unclear();

  const tanks = {}; // tank → MT, or thousands of litres
  used.filter((m) => m.material !== 'Water').forEach((m) => {
    const lot = row('SELECT * FROM raw_material_lots WHERE lot_no = ?', [m.lot_no]);
    if (!lot) throw unclear();
    const gone = lot.received_qty - lot.remaining_qty;
    // drawn_qty is exact. Older batches have only the quantity rounded to 4 decimals: if that is all the lot misses, the lot is full again.
    const exact = m.drawn_qty !== null;
    let back = exact ? m.drawn_qty : m.qty;
    if (Math.abs(gone - back) < (exact ? 1e-9 : 1e-4)) back = gone;
    if (back > gone) throw unclear();
    run('UPDATE raw_material_lots SET remaining_qty = remaining_qty + ? WHERE id = ?', [back, lot.id]);
    const tankId = m.material === BITUMEN ? batch.bitumen_tank_id : lot.tank_id;
    if (tankId) tanks[tankId] = (tanks[tankId] || 0) + (lot.unit === 'MT' ? back : back / 1000);
  });
  Object.entries(tanks).forEach(([tankId, mt]) => {
    const tank = row('SELECT * FROM tanks WHERE id = ?', [Number(tankId)]);
    if (!tank) throw unclear();
    const space = tankSpace(tank);
    if (space.free + 1e-9 < mt) throw spaceError(space, mt, `${batch.batch_no} cannot be edited now, because its raw material has to go back first. ${tank.name}`);
    run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [mt, tank.id]);
  });
}
