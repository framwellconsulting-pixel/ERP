// Goods receipts: raw material arriving at the gate.
import { rows, row, run, transaction } from '../storage/db.js';
import { nowStamp, nextDocNo, yearly, QC_TAG, MATERIALS, lotNumber } from './common.js';
import { latestPurchaseRate, qcReservedMt, tankSpace, spaceError } from './stock.js';
import { getOpenPoItems } from './purchaseOrders.js';
import { insertQcRequest } from './qc.js';

export const nextGrnNo = () => nextDocNo('goods_receipts', 'grn_no', yearly('GRN'), 409);

export const lotNoFor = (material, grnNo) => lotNumber(material, grnNo, nowStamp());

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
