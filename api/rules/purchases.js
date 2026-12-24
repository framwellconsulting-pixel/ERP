// Purchase orders, goods receipts and bills of materials.
import { rows, row, run, transaction } from '../db.js';
import {
  QC_TAG, MATERIALS, materialInfo, round2, nowStamp, nextDocNo, yearly, checkDate, lineAmount
} from './common.js';
import {
  latestRate, latestPurchaseRate, availableStock, qcReservedMt, tankSpace, spaceError, underQcSpotQty, onOrderQty,
  poPending, UNDER_QC_SQL
} from './stock.js';
import { insertQcRequest } from './qc.js';

function insertPurchaseOrder({ supplierId, items, expectedDate, notes, source, status, createdAt, receivedQty }) {
  const clean = (items || []).filter((it) => Number(it.qty) !== 0);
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
    [poNo, Number(supplierId), status || 'Open', source || 'Manual', expectedDate || '', notes || '', total, createdAt || nowStamp()]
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

export function insertBom({ bomNo, name, productId, outputQty, description, components, createdAt }) {
  run(
    'INSERT INTO boms (bom_no, name, product_id, output_qty, output_unit, description, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [bomNo, name, Number(productId), Number(outputQty), 'MT', description || '', 'Active', createdAt || nowStamp()]
  );
  const bomId = row('SELECT last_insert_rowid() AS id').id;
  insertBomComponents(bomId, components);
  return bomId;
}

function insertBomComponents(bomId, components) {
  components.forEach((c) => {
    run(
      'INSERT INTO bom_components (bom_id, material, qty, unit, scrap_pct) VALUES (?,?,?,?,?)',
      [bomId, c.material, Number(c.qty), materialInfo(c.material).unit, Number(c.scrapPct) || 0]
    );
  });
}

export const nextGrnNo = () => nextDocNo('goods_receipts', 'grn_no', yearly('GRN'), 409);

// LOT-BIT-261225-512: material, receipt date with the year, and the end of the receipt number.
export function lotNoFor(material, grnNo) {
  return `LOT-${materialInfo(material).code}-${nowStamp().slice(2, 10).replace(/-/g, '')}-${grnNo.slice(-3)}`;
}

export function getGrnContext(draftId) {
  const suppliers = rows('SELECT * FROM suppliers ORDER BY name');
  const rawTanks = rows("SELECT * FROM tanks WHERE category IN ('bitumen','chemical','polymer') ORDER BY id");
  rawTanks.forEach((t) => { t.under_qc_mt = qcReservedMt(t.id); });
  const recentReceipts = rows("SELECT * FROM goods_receipts WHERE status != 'Draft' ORDER BY id DESC LIMIT 5");
  const drafts = rows("SELECT * FROM goods_receipts WHERE status = 'Draft' ORDER BY id DESC");
  const draft = drafts.find((g) => g.id === Number(draftId)) || null;
  const purchaseRates = {};
  MATERIALS.filter((m) => m.purchasable).forEach((m) => { purchaseRates[m.name] = latestPurchaseRate(m.name); });
  return { suppliers, rawTanks, recentReceipts, drafts, draft, nextGrnNo: nextGrnNo(), purchaseRates, openPoItems: getOpenPoItems() };
}

export function deleteReceiptDraft(id) {
  return transaction(() => {
    if (!row("SELECT 1 AS x FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(id)])) throw new Error('Only a draft receipt can be deleted.');
    run('DELETE FROM goods_receipts WHERE id = ?', [Number(id)]);
    return { ok: true };
  });
}

export function saveReceipt(payload) {
  const now = nowStamp();
  const grossKg = Number(payload.grossKg) || 0;
  const tareKg = Number(payload.tareKg) || 0;
  const netMt = Math.max(0, (grossKg - tareKg) / 1000);
  const isBitumen = payload.material === 'Bitumen';
  const units = isBitumen ? netMt : netMt * 1000;
  const rate = Number(payload.rate) || 0;
  const freight = Number(payload.freight) || 0;
  const tax = Number(payload.tax) || 0;
  const landed = units > 0 ? rate + (freight + tax) / units : rate;
  const qtyForLot = isBitumen ? netMt : netMt * 1000;
  const unitForLot = isBitumen ? 'MT' : 'kg';
  const expectedCategory = isBitumen ? 'bitumen' : payload.material === 'Polymer' ? 'polymer' : 'chemical';

  return transaction(() => {
    if (!MATERIALS.some((m) => m.purchasable && m.name === payload.material)) throw new Error('Choose a material from the list.');
    if (!row('SELECT 1 AS x FROM suppliers WHERE id = ?', [Number(payload.supplierId)])) throw new Error('Select a supplier.');
    if ([grossKg, tareKg, rate, freight, tax, Number(payload.challanQty) || 0].some((n) => n < 0)) {
      throw new Error('Weights, rate and charges cannot be negative.');
    }
    const tank = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.tankId, expectedCategory]);
    if (!tank) throw new Error('Select a storage tank that matches this material.');
    if (payload.isConfirm && (netMt <= 0 || grossKg < tareKg)) {
      throw new Error('Net received quantity must be greater than zero and gross weight must exceed tare weight.');
    }
    if (payload.isConfirm) {
      if (!String(payload.challanNo || '').trim() || !String(payload.vehicleNo || '').trim()) {
        throw new Error('Enter the challan number and the vehicle number.');
      }
      if (!(rate > 0)) throw new Error('Enter the rate; it must be more than ₹ 0.');
      const space = tankSpace(tank);
      if (space.free + 1e-9 < netMt) throw spaceError(tank, space, netMt);
    }

    // Saving an opened draft replaces it and keeps its receipt number.
    const draft = payload.draftId ? row("SELECT * FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(payload.draftId)]) : null;
    if (payload.draftId && !draft) throw new Error('This draft receipt has already been confirmed or deleted.');
    const grnNo = draft ? draft.grn_no : nextGrnNo();
    const lotNo = lotNoFor(payload.material, grnNo);
    if (draft) run('DELETE FROM goods_receipts WHERE id = ?', [draft.id]);

    // Every confirmed receipt goes to QC; stock and the PO line move only when QC approves it.
    const status = payload.isConfirm ? 'Confirmed' : 'Draft';
    const qcResult = payload.isConfirm ? QC_TAG : 'Pending';
    run(
      `INSERT INTO goods_receipts (grn_no, lot_no, material, supplier_id, challan_no, vehicle_no, challan_qty_mt,
        gross_kg, tare_kg, net_mt, rate, freight, non_claimable_tax, landed_cost_per_unit, grade_viscosity, temp_c,
        test_cert_name, qc_result, tank_id, remarks, status, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        grnNo, lotNo, payload.material, payload.supplierId, payload.challanNo, payload.vehicleNo,
        payload.challanQty, grossKg, tareKg, netMt, rate, freight, tax, landed, payload.grade, payload.tempC,
        payload.certName, qcResult, payload.tankId, payload.remarks, status, now
      ]
    );

    const grnId = row('SELECT last_insert_rowid() AS id').id;
    if (payload.poItemId) {
      const poItem = row(
        `SELECT i.*, p.status AS po_status, p.supplier_id, p.po_no FROM po_items i JOIN purchase_orders p ON p.id = i.po_id WHERE i.id = ?`,
        [Number(payload.poItemId)]
      );
      if (!poItem || !['Open', 'Partially received'].includes(poItem.po_status)) {
        throw new Error('The selected purchase order line is no longer open.');
      }
      if (poItem.material.toLowerCase() !== String(payload.material).toLowerCase()) {
        throw new Error(`The selected PO line is for ${poItem.material}, not ${payload.material}.`);
      }
      if (poItem.supplier_id !== Number(payload.supplierId)) {
        throw new Error(`${poItem.po_no} was placed with another supplier. Choose that supplier, or receive this as a spot purchase.`);
      }
      run('UPDATE goods_receipts SET po_item_id = ? WHERE id = ?', [poItem.id, grnId]);
    }

    let qc = null;
    if (payload.isConfirm) {
      // The lot exists for tracing but is not usable (FIFO reads only Accepted lots) until QC approves it.
      run(
        `INSERT INTO raw_material_lots (lot_no, material, supplier_id, tank_id, received_qty, remaining_qty, unit,
          landed_rate, received_at, qc_status) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [
          lotNo, payload.material, payload.supplierId, payload.tankId, qtyForLot, qtyForLot,
          unitForLot, landed, now, QC_TAG
        ]
      );
      qc = insertQcRequest('purchase', grnId, payload.receivedBy || 'Stores', now);
    }
    return { ok: true, grnId, grnNo, lotNo, qcRequestId: qc ? qc.id : null, qcNo: qc ? qc.qcNo : null };
  });
}

// ---------- Purchases: purchase orders ----------

export function refreshPoStatus(poId) {
  const items = rows('SELECT qty, received_qty FROM po_items WHERE po_id = ?', [poId]);
  const allIn = items.every((it) => it.received_qty >= it.qty * 0.98);
  const anyIn = items.some((it) => it.received_qty > 0);
  run('UPDATE purchase_orders SET status = ? WHERE id = ?', [allIn ? 'Received' : anyIn ? 'Partially received' : 'Open', poId]);
}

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

export function getOpenPoItems() {
  return rows(
    `SELECT i.*, p.po_no, p.supplier_id, p.expected_date, s.name AS supplier_name, ${UNDER_QC_SQL}
       FROM po_items i JOIN purchase_orders p ON p.id = i.po_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.status IN ('Open', 'Partially received') AND i.received_qty < i.qty * 0.98
      ORDER BY p.expected_date ASC, i.id ASC`
  );
}

// ---------- Bill of materials & raw material purchase planning ----------

export function getBoms() {
  return rows(
    `SELECT b.*, p.name AS product_name, p.grade, p.line, p.code AS product_code
       FROM boms b LEFT JOIN products p ON p.id = b.product_id
      WHERE b.status = 'Active' ORDER BY b.id`
  ).map((bom) => {
    const components = rows('SELECT * FROM bom_components WHERE bom_id = ? ORDER BY id', [bom.id])
      .map((c) => ({ ...c, rate: latestRate(c.material) }));
    const materialCost = components.reduce((s, c) => s + c.qty * (1 + c.scrap_pct / 100) * c.rate, 0);
    return { ...bom, components, materialCost, costPerMt: bom.output_qty > 0 ? materialCost / bom.output_qty : 0 };
  });
}

function validateBom(payload) {
  if (!String(payload.name || '').trim()) throw new Error('Name is required.');
  if (!row('SELECT id FROM products WHERE id = ?', [Number(payload.productId)])) throw new Error('Select an item to produce.');
  if (!(Number(payload.outputQty) > 0)) throw new Error('Quantity must be greater than zero.');
  const components = payload.components || [];
  if (!components.some((c) => c.material)) throw new Error('Add at least one component with a quantity.');
  const seen = new Set();
  components.forEach((c, i) => {
    if (!c.material) throw new Error(`Choose the material on component line ${i + 1}, or remove the line.`);
    if (!(Number(c.qty) > 0)) throw new Error(`Enter a quantity above 0 for ${c.material}, or remove the line.`);
    const key = c.material.toLowerCase();
    if (seen.has(key)) throw new Error(`${c.material} is listed twice. Combine it into one component line.`);
    seen.add(key);
    if (Number(c.scrapPct) < 0 || Number(c.scrapPct) > 50) throw new Error('Scrap percentage must be between 0 and 50.');
  });
  return components;
}

export function saveBom(payload) {
  return transaction(() => {
    const components = validateBom(payload);
    if (payload.id) {
      const existing = row('SELECT id FROM boms WHERE id = ?', [Number(payload.id)]);
      if (!existing) throw new Error('This bill of materials no longer exists.');
      run('UPDATE boms SET name=?, product_id=?, output_qty=?, description=? WHERE id=?',
        [payload.name.trim(), Number(payload.productId), Number(payload.outputQty), payload.description || '', Number(payload.id)]);
      run('DELETE FROM bom_components WHERE bom_id = ?', [Number(payload.id)]);
      insertBomComponents(Number(payload.id), components);
      return { bomId: Number(payload.id) };
    }
    const bomNo = payload.bomNo && !row('SELECT id FROM boms WHERE bom_no = ?', [payload.bomNo])
      ? payload.bomNo
      : nextDocNo('boms', 'bom_no', 'BOM-', 0, 5);
    return { bomId: insertBom({ ...payload, name: payload.name.trim(), bomNo, components }), bomNo };
  });
}

export function planRequirements(planLines) {
  const totals = {};
  (planLines || []).forEach((line) => {
    const qty = Number(line.qty) || 0;
    if (qty <= 0) return;
    const bom = row('SELECT * FROM boms WHERE id = ?', [Number(line.bomId)]);
    if (!bom) return;
    const factor = qty / bom.output_qty;
    rows('SELECT * FROM bom_components WHERE bom_id = ?', [bom.id]).forEach((c) => {
      const key = c.material;
      totals[key] = totals[key] || { material: c.material, unit: c.unit, required: 0 };
      totals[key].required += c.qty * factor * (1 + c.scrap_pct / 100);
    });
  });
  return MATERIALS.filter((m) => totals[m.name]).map((m) => {
    const t = totals[m.name];
    const required = round2(t.required);
    if (!m.purchasable) {
      return { ...t, required, purchasable: false, available: null, onOrder: 0, underQc: 0, shortfall: 0, rate: m.defaultRate, estCost: 0, supplierId: null };
    }
    const available = round2(availableStock(m.name));
    const onOrder = round2(onOrderQty(m.name));
    const underQc = round2(underQcSpotQty(m.name));
    const shortfall = round2(Math.max(0, required - available - onOrder - underQc));
    const rate = latestPurchaseRate(m.name);
    return { ...t, required, purchasable: true, available, onOrder, underQc, shortfall, rate, estCost: round2(shortfall * rate), supplierId: m.supplierId };
  });
}

export function createPurchaseOrders(lines, meta = {}) {
  return transaction(() => {
    const bySupplier = {};
    (lines || []).filter((l) => Number(l.qty) !== 0).forEach((l) => {
      const sid = Number(l.supplierId);
      bySupplier[sid] = bySupplier[sid] || [];
      bySupplier[sid].push(l);
    });
    const created = Object.entries(bySupplier).map(([supplierId, items]) =>
      insertPurchaseOrder({ supplierId, items, expectedDate: meta.expectedDate, notes: meta.notes, source: meta.source || 'Manual' }));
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
        WHERE i.po_id = ? AND g.status = 'Confirmed' AND g.qc_result = ?`,
      [po.id, QC_TAG]
    ).c;
    if (underQc) throw new Error(`${po.po_no} has ${underQc} receipt${underQc > 1 ? 's' : ''} under QC. Wait for QC to approve or reject before cancelling.`);
    run("UPDATE purchase_orders SET status = 'Cancelled' WHERE id = ?", [po.id]);
    return { ok: true };
  });
}

export const nextBomNo = () => nextDocNo('boms', 'bom_no', 'BOM-', 0, 5);

export function deleteBom(id) {
  return transaction(() => {
    run("UPDATE boms SET status = 'Archived' WHERE id = ?", [Number(id)]);
    return { ok: true };
  });
}

export const getSuppliers = () => rows('SELECT * FROM suppliers ORDER BY name');
