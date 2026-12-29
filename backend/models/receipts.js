// Goods receipts: raw material arriving at the gate.
import { rows, row, run, transaction } from '../storage/db.js';
import { nowStamp, nextDocNo, yearly, round2, round3, QC_TAG, MATERIALS, isInLitres, lotNumber, materialInfo, ownQty } from './common.js';
import { latestPurchaseRate, receivingTank, spaceError } from './stock.js';
import { getOpenPoItems } from './purchaseOrders.js';
import { checkMayFinish } from './corrections.js';
import { insertQcRequest } from './qc.js';

export const nextGrnNo = () => nextDocNo('goods_receipts', 'grn_no', yearly('GRN'), 409);

// What the screens get of a receipt (alias g). Its tank, and the grade, temperature and certificate of old receipts, stay in the database.
export const RECEIPT_COLUMNS = `g.id, g.grn_no, g.lot_no, g.material, g.supplier_id, g.challan_no, g.vehicle_no, g.challan_qty_mt, g.gross_kg, g.tare_kg,
  g.net_mt, g.rate, g.freight, g.non_claimable_tax, g.landed_cost_per_unit, g.qc_result, g.remarks, g.status, g.created_at, g.po_item_id, g.reopened_by`;

// The cost of a receipt can be corrected until some of its lot is used; after that it is part of a batch's cost.
const COST_OPEN_SQL = `SELECT ${RECEIPT_COLUMNS}, s.name AS supplier_name FROM goods_receipts g LEFT JOIN suppliers s ON s.id = g.supplier_id
  LEFT JOIN raw_material_lots l ON l.lot_no = g.lot_no
  WHERE g.status = 'Confirmed' AND g.qc_result != 'Rejected' AND (l.id IS NULL OR l.remaining_qty >= l.received_qty - 1e-9)`;

const BAD_COST = 'Rate, freight and tax must be plain numbers.';

// Rate per unit of the material (MT, kg or L), with freight and tax spread over the load.
function landedRate(material, netMt, { rate, freight, tax }) {
  const units = ownQty(material, netMt);
  const landed = units > 0 ? rate + (freight + tax) / units : rate;
  if (!Number.isFinite(landed)) throw new Error(BAD_COST);
  return landed;
}

// What arrived. Diesel is entered in litres and kept in thousands of litres, everything else is weighed.
// Only the fields of its own kind count, so a draft whose material changes keeps no quantity of the other kind.
function quantityOf(payload) {
  const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  if (isInLitres(payload.material)) {
    return { grossKg: 0, tareKg: 0, netMt: round3(number(payload.litres)) / 1000, challanQty: round3(number(payload.challanLitres)) / 1000 };
  }
  const [grossKg, tareKg] = [number(payload.grossKg), number(payload.tareKg)];
  return { grossKg, tareKg, netMt: Math.max(0, (grossKg - tareKg) / 1000), challanQty: payload.challanQty };
}

// Money to the paisa; a blank is 0.
function costsOf({ rate, freight, tax }) {
  const money = (value) => {
    const amount = Number(value || 0);
    if (!Number.isFinite(amount) || !Number.isFinite(round2(amount))) throw new Error(BAD_COST);
    return round2(amount);
  };
  return { rate: money(rate), freight: money(freight), tax: money(tax) };
}

// The gate enters no costs. What someone else entered on the draft stays while the draft is for the same goods.
// Otherwise a draft has no rate, and confirming it takes the rate of its PO line, or the last rate paid.
function costsAtGate(payload, draft) {
  const sameGoods = draft && draft.material === payload.material && draft.supplier_id === Number(payload.supplierId)
    && (draft.po_item_id || 0) === Number(payload.poItemId || 0);
  if (sameGoods && draft.rate > 0) return costsOf({ rate: draft.rate, freight: draft.freight, tax: draft.non_claimable_tax });
  if (!payload.isConfirm) return costsOf({});
  const poItem = payload.poItemId ? row('SELECT rate FROM po_items WHERE id = ?', [Number(payload.poItemId)]) : null;
  return costsOf({ rate: poItem?.rate || latestPurchaseRate(payload.material, Number(payload.supplierId)) });
}

export function correctReceiptCosts(id, payload) {
  return transaction(() => {
    const grn = row(`${COST_OPEN_SQL} AND g.id = ?`, [Number(id)]);
    if (!grn) throw new Error('The cost of this receipt can no longer be changed: some of its lot is used, or QC rejected it.');
    const costs = costsOf(payload);
    if (!(costs.rate > 0)) throw new Error('Enter the rate; it must be more than ₹ 0.');
    if (costs.freight < 0 || costs.tax < 0) throw new Error('Charges cannot be negative.');
    const landed = landedRate(grn.material, grn.net_mt, costs);
    run('UPDATE goods_receipts SET rate = ?, freight = ?, non_claimable_tax = ?, landed_cost_per_unit = ? WHERE id = ?',
      [costs.rate, costs.freight, costs.tax, landed, grn.id]);
    run('UPDATE raw_material_lots SET landed_rate = ? WHERE lot_no = ?', [landed, grn.lot_no]);
    return { ok: true, grnNo: grn.grn_no };
  });
}

export function getGrnContext(draftId) {
  const suppliers = rows('SELECT * FROM suppliers ORDER BY name');
  const recentReceipts = rows(`SELECT ${RECEIPT_COLUMNS} FROM goods_receipts g WHERE status != 'Draft' ORDER BY id DESC LIMIT 5`);
  const drafts = rows(`SELECT ${RECEIPT_COLUMNS} FROM goods_receipts g WHERE status = 'Draft' ORDER BY id DESC`);
  const draft = drafts.find((g) => g.id === Number(draftId)) || null;
  const costReceipts = rows(`${COST_OPEN_SQL} ORDER BY g.id DESC`);
  const purchaseRates = {};
  const receivingTanks = {}; // where each material would go now, for the stock preview
  MATERIALS.filter((m) => m.purchasable).forEach((m) => {
    purchaseRates[m.name] = latestPurchaseRate(m.name);
    receivingTanks[m.name] = receivingTank(m.name);
  });
  return { suppliers, receivingTanks, recentReceipts, costReceipts, drafts, draft, nextGrnNo: nextGrnNo(), purchaseRates, openPoItems: getOpenPoItems(draft?.reopened_by ? draft.po_item_id : null) };
}

export function deleteReceiptDraft(id, role) {
  return transaction(() => {
    const draft = row("SELECT * FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(id)]);
    if (!draft) throw new Error('Only a draft receipt can be deleted.');
    checkMayFinish(draft, draft.grn_no, role);
    run('DELETE FROM goods_receipts WHERE id = ?', [Number(id)]);
    return { ok: true };
  });
}

export function saveReceipt(payload) {
  const { grossKg, tareKg, netMt, challanQty } = quantityOf(payload);
  const qtyForLot = ownQty(payload.material, netMt);

  return transaction(() => {
    if (!MATERIALS.some((m) => m.purchasable && m.name === payload.material)) throw new Error('Choose a material from the list.');
    if (!row('SELECT 1 AS x FROM suppliers WHERE id = ?', [Number(payload.supplierId)])) throw new Error('Select a supplier.');
    // Saving an opened draft replaces it and keeps its receipt number.
    const draft = payload.draftId ? row("SELECT * FROM goods_receipts WHERE id = ? AND status = 'Draft'", [Number(payload.draftId)]) : null;
    if (payload.draftId && !draft) throw new Error('This draft receipt has already been confirmed or deleted.');
    if (draft) checkMayFinish(draft, draft.grn_no, payload.role);
    const now = nowStamp();
    // A corrected receipt keeps its day, its lot number, who received it and its purchase order line.
    const corrected = draft?.reopened_by ? draft : null;
    const receivedAt = corrected?.created_at || now;
    const costs = payload.atGate ? costsAtGate(payload, draft) : costsOf(payload);
    const { rate, freight, tax } = costs;
    const landed = landedRate(payload.material, netMt, costs);
    if ([grossKg, tareKg, netMt, rate, freight, tax, Number(challanQty) || 0].some((n) => n < 0)) {
      throw new Error('Weights, litres, rate and charges cannot be negative.');
    }
    if (payload.isConfirm && isInLitres(payload.material) && !(netMt > 0)) throw new Error('Enter the litres received; it must be more than 0.');
    if (payload.isConfirm && (netMt <= 0 || grossKg < tareKg)) {
      throw new Error('Net received quantity must be greater than zero and gross weight must exceed tare weight.');
    }
    // The tank is picked when the receipt is confirmed; a draft has none yet.
    const tank = payload.isConfirm ? receivingTank(payload.material) : null;
    if (payload.isConfirm) {
      if (!String(payload.challanNo || '').trim() || !String(payload.vehicleNo || '').trim()) {
        throw new Error('Enter the challan number and the vehicle number.');
      }
      if (!(rate > 0)) throw new Error('Enter the rate; it must be more than ₹ 0.');
      if (!tank) throw new Error(`There is no storage tank for ${payload.material}.`);
      if (tank.free + 1e-9 < netMt) throw spaceError(tank, netMt, `No tank has room for this load. ${tank.name}`);
    }
    // No longer entered, but what an old draft has stays with it.
    const old = draft?.material === payload.material ? draft : {};

    const grnNo = draft ? draft.grn_no : nextGrnNo();
    const lotNo = corrected?.material === payload.material ? corrected.lot_no : lotNumber(payload.material, grnNo, receivedAt);
    if (draft) run('DELETE FROM goods_receipts WHERE id = ?', [draft.id]);

    // Every confirmed receipt goes to QC; stock and the PO line move only when QC approves it.
    const status = payload.isConfirm ? 'Confirmed' : 'Draft';
    const qcResult = payload.isConfirm ? QC_TAG : 'Pending';
    run(
      `INSERT INTO goods_receipts (grn_no, lot_no, material, supplier_id, challan_no, vehicle_no, challan_qty_mt,
        gross_kg, tare_kg, net_mt, rate, freight, non_claimable_tax, landed_cost_per_unit, grade_viscosity, temp_c,
        test_cert_name, qc_result, tank_id, remarks, status, created_at, id, reopened_by, received_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        grnNo, lotNo, payload.material, payload.supplierId, payload.challanNo, payload.vehicleNo,
        challanQty, grossKg, tareKg, netMt, rate, freight, tax, landed, old.grade_viscosity ?? null, old.temp_c ?? null,
        old.test_cert_name ?? null, qcResult, tank?.id ?? null, payload.remarks, status, receivedAt, corrected?.id, corrected?.reopened_by, corrected?.received_by
      ]
    );

    const grnId = row('SELECT last_insert_rowid() AS id').id;
    if (payload.poItemId) {
      const poItem = row(
        `SELECT i.*, p.status AS po_status, p.supplier_id, p.po_no FROM po_items i JOIN purchase_orders p ON p.id = i.po_id WHERE i.id = ?`,
        [Number(payload.poItemId)]
      );
      // Its own line may have been completed by another receipt meanwhile.
      const own = corrected?.po_item_id === poItem?.id && poItem?.po_status === 'Received';
      if (!poItem || !(own || ['Open', 'Partially received'].includes(poItem.po_status))) {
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
          lotNo, payload.material, payload.supplierId, tank.id, qtyForLot, qtyForLot,
          materialInfo(payload.material).unit, landed, receivedAt, QC_TAG
        ]
      );
      qc = insertQcRequest('purchase', grnId, corrected?.received_by || payload.receivedBy || 'Stores', now);
    }
    return { ok: true, grnId, grnNo, lotNo, qcRequestId: qc ? qc.id : null, qcNo: qc ? qc.qcNo : null };
  });
}
