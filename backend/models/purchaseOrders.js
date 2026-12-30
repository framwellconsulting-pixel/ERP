// Purchase orders to suppliers.
import { rows, row, run, transaction } from '../storage/db.js';
import { nowStamp, nextDocNo, yearly, checkDate, checkNumber, fieldText, MATERIALS, MAX, QC_TAG, materialInfo, round2, round3, lineAmount } from './common.js';
import { UNDER_QC_SQL, poPending } from './stock.js';

export function getPurchaseOrders() {
  const orders = rows(
    `SELECT p.*, s.name AS supplier_name, s.code AS supplier_code
       FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id
      ORDER BY p.id DESC`
  );
  return orders.map((po) => {
    const items = rows(`SELECT i.*, ${UNDER_QC_SQL} FROM po_items i WHERE i.po_id = ? ORDER BY i.id`, [po.id])
      .map((it) => ({ ...it, pending_qty: poPending(it) }));
    const open = ['Open', 'Partially received'].includes(po.status);
    // Value of what is still to come, for the "on order" totals.
    return { ...po, items, open_value: open ? round2(items.reduce((s, it) => s + it.pending_qty * it.rate, 0)) : 0 };
  });
}

// keepId: also this line, open or not: a receipt being corrected stays on its line.
export function getOpenPoItems(keepId = null) {
  return rows(
    `SELECT i.*, p.po_no, p.supplier_id, p.expected_date, s.name AS supplier_name, ${UNDER_QC_SQL}
       FROM po_items i JOIN purchase_orders p ON p.id = i.po_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE (p.status IN ('Open', 'Partially received') AND i.received_qty < i.qty * 0.98) OR i.id = ?
      ORDER BY p.expected_date ASC, i.id ASC`,
    [keepId]
  );
}

function insertPurchaseOrder({ supplierId, items, expectedDate, notes, source, status, createdAt, receivedQty }) {
  const clean = (items || []).filter((it) => Number(it.qty) !== 0).map((it) => {
    const material = MATERIALS.find((m) => m.purchasable && m.name === it.material);
    if (!material) throw new Error('Choose the material on every line from the list.');
    return {
      material: material.name, qty: round3(checkNumber(it.qty, `The quantity of ${material.name}`, material.unit === 'MT' ? MAX.orderMt : MAX.orderQty)),
      rate: round2(checkNumber(it.rate, `The rate of ${material.name}`, MAX.rate))
    };
  });
  if (!row('SELECT id FROM suppliers WHERE id = ?', [Number(supplierId)])) throw new Error('Select a supplier.');
  if (!clean.length) throw new Error('Add at least one material with a quantity.');
  clean.forEach((it) => {
    if (!(Number(it.qty) > 0)) throw new Error(`Enter a quantity above 0 for ${it.material}.`);
    if (!(Number(it.rate) > 0)) throw new Error(`Enter a rate above ₹ 0 for ${it.material}.`);
  });
  if (expectedDate) checkDate(expectedDate, 'expected delivery date');
  const total = round2(clean.reduce((s, it) => s + lineAmount(it), 0));
  const poNo = nextDocNo('purchase_orders', 'po_no', yearly('PO'), 29);
  run(
    'INSERT INTO purchase_orders (po_no, supplier_id, status, source, expected_date, notes, total, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [poNo, Number(supplierId), status || 'Open', source || 'Manual', expectedDate || '', fieldText(notes, 'The notes', 300), total, createdAt || nowStamp()]
  );
  const poId = row('SELECT last_insert_rowid() AS id').id;
  clean.forEach((it) => {
    const unit = materialInfo(it.material).unit;
    run(
      'INSERT INTO po_items (po_id, material, qty, unit, rate, amount, received_qty) VALUES (?,?,?,?,?,?,?)',
      [poId, it.material, Number(it.qty), unit, Number(it.rate), lineAmount(it), receivedQty ? Number(it.qty) : 0]
    );
  });
  return { poId, poNo };
}

export function createPurchaseOrders(lines, sentMeta) {
  const meta = sentMeta || {};
  return transaction(() => {
    const bySupplier = {};
    (lines || []).filter((l) => Number(l.qty) !== 0).forEach((l) => {
      const sid = Number(l.supplierId);
      bySupplier[sid] = bySupplier[sid] || [];
      bySupplier[sid].push(l);
    });
    const created = Object.entries(bySupplier).map(([supplierId, items]) =>
      insertPurchaseOrder({ supplierId, items, expectedDate: meta.expectedDate, notes: meta.notes, source: fieldText(meta.source, 'The source', 40) || 'Manual' }));
    if (!created.length) throw new Error('There is nothing to order: every line has a zero quantity.');
    return created;
  });
}

export function cancelPurchaseOrder(id) {
  return transaction(() => {
    const po = row('SELECT * FROM purchase_orders WHERE id = ?', [Number(id)]);
    if (!po) throw new Error('Purchase order not found.');
    if (po.status !== 'Open') throw new Error('Only open purchase orders with nothing received can be cancelled.');
    const underQc = row(
      `SELECT COUNT(*) AS c FROM goods_receipts g JOIN po_items i ON i.id = g.po_item_id
        WHERE i.po_id = ? AND ((g.status = 'Confirmed' AND g.qc_result = ?) OR (g.status = 'Draft' AND g.reopened_by IS NOT NULL))`,
      [po.id, QC_TAG]
    ).c;
    if (underQc) throw new Error(`${po.po_no} has ${underQc} receipt${underQc > 1 ? 's' : ''} under QC or being corrected. Wait for QC to approve or reject before cancelling.`);
    run("UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?", [po.id]);
    return { ok: true };
  });
}

export function refreshPoStatus(poId) {
  const items = rows('SELECT qty, received_qty FROM po_items WHERE po_id = ?', [poId]);
  const allIn = items.every((it) => it.received_qty >= it.qty * 0.98);
  const anyIn = items.some((it) => it.received_qty > 0);
  run('UPDATE purchase_orders SET status = ? WHERE id = ?', [allIn ? 'Received' : anyIn ? 'Partially received' : 'Open', poId]);
}
