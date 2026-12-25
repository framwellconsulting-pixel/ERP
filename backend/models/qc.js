// Quality control: receipts and batches wait here until QC approves or rejects them.
import { rows, row, run, transaction } from '../storage/db.js';
import { QC_TAG, round2, nowStamp, nextDocNo, yearly } from './common.js';
import { refreshPoStatus } from './purchaseOrders.js';

export function insertQcRequest(kind, refId, requestedBy, requestedAt, stockPosted = false) {
  const qcNo = nextDocNo('qc_requests', 'qc_no', yearly('QC'), 0, 5);
  run('INSERT INTO qc_requests (qc_no, kind, ref_id, status, requested_by, requested_at, stock_posted) VALUES (?,?,?,?,?,?,?)',
    [qcNo, kind, Number(refId), 'Pending', requestedBy || '', requestedAt || nowStamp(), stockPosted ? 1 : 0]);
  return { id: row('SELECT last_insert_rowid() AS id').id, qcNo };
}

// Anything tagged "Under QC" must be in the QC queue, including rows from older or seeded databases.
export function ensureQcRequests() {
  // The old flow left QC open in two ways; both now belong in the QC queue so QC can close them.
  //  - Receipts on "Hold" (re-test pending): not in stock, exactly like a receipt under QC.
  rows("SELECT * FROM goods_receipts WHERE status = 'Confirmed' AND qc_result = 'Hold' ORDER BY id").forEach((g) => {
    run('UPDATE goods_receipts SET qc_result = ? WHERE id = ?', [QC_TAG, g.id]);
    run("UPDATE raw_material_lots SET qc_status = ? WHERE lot_no = ? AND qc_status = 'Hold'", [QC_TAG, g.lot_no]);
  });
  //  - Batches "In progress" with QC pending: their output was already put into the tank, so the request
  //    is flagged stock_posted. Approving changes no stock; rejecting takes the output back out.
  rows("SELECT * FROM production_batches WHERE status = 'In progress' AND qc_status = 'Pending' ORDER BY id").forEach((b) => {
    run('UPDATE production_batches SET status = ? WHERE id = ?', [QC_TAG, b.id]);
    insertQcRequest('production', b.id, b.operator_name, b.created_at, true);
  });

  rows(`SELECT g.* FROM goods_receipts g WHERE g.status = 'Confirmed' AND g.qc_result = ?
         AND NOT EXISTS (SELECT 1 FROM qc_requests q WHERE q.kind = 'purchase' AND q.ref_id = g.id) ORDER BY g.id`, [QC_TAG])
    .forEach((g) => insertQcRequest('purchase', g.id, 'Stores', g.created_at));
  rows(`SELECT b.* FROM production_batches b WHERE b.status = ?
         AND NOT EXISTS (SELECT 1 FROM qc_requests q WHERE q.kind = 'production' AND q.ref_id = b.id) ORDER BY b.id`, [QC_TAG])
    .forEach((b) => insertQcRequest('production', b.id, b.operator_name, b.created_at));
}

export function getQcRequests() {
  const purchase = rows(
    `SELECT q.*, g.grn_no, g.lot_no, g.material, g.net_mt, g.challan_no, g.vehicle_no, g.challan_qty_mt, g.grade_viscosity,
            g.temp_c, g.test_cert_name, g.landed_cost_per_unit, g.remarks AS source_remarks, g.tank_id, g.qc_result,
            s.name AS supplier_name, t.name AS tank_name, p.po_no
       FROM qc_requests q JOIN goods_receipts g ON g.id = q.ref_id
       LEFT JOIN suppliers s ON s.id = g.supplier_id LEFT JOIN tanks t ON t.id = g.tank_id
       LEFT JOIN po_items pi ON pi.id = g.po_item_id LEFT JOIN purchase_orders p ON p.id = pi.po_id
      WHERE q.kind = 'purchase' ORDER BY q.id DESC`
  ).map((r) => {
    const isBitumen = r.material === 'Bitumen';
    return { ...r, qty: isBitumen ? r.net_mt : round2(r.net_mt * 1000), unit: isBitumen ? 'MT' : 'kg' };
  });
  const production = rows(
    `SELECT q.*, b.batch_no, b.line, b.grade, b.finished_qty_mt, b.bitumen_qty_mt, b.yield_pct, b.cost_per_mt,
            b.total_raw_cost, b.operator_name, b.remarks AS source_remarks, b.soap_ph, b.bitumen_temp_c,
            b.blending_temp_c, b.mixing_time_min, b.start_time, b.end_time, b.output_tank_id, t.name AS tank_name
       FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id LEFT JOIN tanks t ON t.id = b.output_tank_id
      WHERE q.kind = 'production' ORDER BY q.id DESC`
  );
  return { purchase, production };
}

export function qcPendingCounts() {
  const counts = { purchase: 0, production: 0 };
  rows(`SELECT q.kind, COUNT(*) AS c FROM qc_requests q
         WHERE q.status = 'Pending'
           AND ((q.kind = 'purchase' AND EXISTS (SELECT 1 FROM goods_receipts g WHERE g.id = q.ref_id))
             OR (q.kind = 'production' AND EXISTS (SELECT 1 FROM production_batches b WHERE b.id = q.ref_id)))
         GROUP BY q.kind`)
    .forEach((r) => { counts[r.kind] = r.c; });
  return { ...counts, total: counts.purchase + counts.production };
}

export function decideQc(payload) {
  return transaction(() => {
    const req = row('SELECT * FROM qc_requests WHERE id = ?', [Number(payload.requestId)]);
    if (!req) throw new Error('QC request not found.');
    if (req.status !== 'Pending') throw new Error(`${req.qc_no} has already been ${req.status.toLowerCase()}.`);
    const decision = payload.decision;
    if (!['Approved', 'Rejected'].includes(decision)) throw new Error('Choose approve or reject.');
    const remarks = String(payload.remarks || '').trim();
    if (!remarks) throw new Error('Enter QC remarks. The item stays under QC until remarks and a QC file are added.');
    const fileName = String(payload.fileName || '').trim();
    if (!fileName) throw new Error('Attach the QC report file. The item stays under QC until remarks and a QC file are added.');
    if (!['QC', 'Manager'].includes(payload.role)) throw new Error('Only QC staff or a manager can approve or reject.');
    const approved = decision === 'Approved';

    if (req.kind === 'purchase') {
      const grn = row('SELECT * FROM goods_receipts WHERE id = ?', [req.ref_id]);
      if (!grn) throw new Error('The goods receipt for this QC request no longer exists.');
      if (grn.status !== 'Confirmed' || grn.qc_result !== QC_TAG) {
        throw new Error(`${grn.grn_no} is no longer waiting for QC (it is ${String(grn.qc_result).toLowerCase()}).`);
      }
      if (approved) {
        const tank = row('SELECT * FROM tanks WHERE id = ?', [grn.tank_id]);
        if (!tank) throw new Error('The receiving tank for this goods receipt no longer exists.');
        const free = tank.capacity_mt - tank.current_mt;
        if (free + 1e-9 < grn.net_mt) {
          throw new Error(`${tank.name} has only ${free.toFixed(1)} MT free for ${grn.net_mt.toFixed(2)} MT. Make room before approving.`);
        }
        run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [grn.net_mt, tank.id]);
        if (grn.po_item_id) {
          const poItem = row(
            'SELECT i.*, p.status AS po_status FROM po_items i JOIN purchase_orders p ON p.id = i.po_id WHERE i.id = ?',
            [grn.po_item_id]
          );
          // Also record over-deliveries on a PO that an earlier receipt already closed; skip cancelled POs.
          if (poItem && poItem.po_status !== 'Cancelled') {
            const qty = grn.material === 'Bitumen' ? grn.net_mt : grn.net_mt * 1000;
            run('UPDATE po_items SET received_qty = received_qty + ? WHERE id = ?', [qty, poItem.id]);
            refreshPoStatus(poItem.po_id);
          }
        }
      }
      const result = approved ? 'Accepted' : 'Rejected';
      run('UPDATE goods_receipts SET qc_result = ? WHERE id = ?', [result, grn.id]);
      if (row('SELECT 1 AS x FROM raw_material_lots WHERE lot_no = ?', [grn.lot_no])) {
        run('UPDATE raw_material_lots SET qc_status = ? WHERE lot_no = ?', [result, grn.lot_no]);
      } else {
        // Old "Hold" receipts may have no lot yet: create it so approved stock is traceable and usable.
        const isBitumen = grn.material === 'Bitumen';
        const qty = isBitumen ? grn.net_mt : grn.net_mt * 1000;
        run(
          `INSERT INTO raw_material_lots (lot_no, material, supplier_id, tank_id, received_qty, remaining_qty, unit,
            landed_rate, received_at, qc_status) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [grn.lot_no, grn.material, grn.supplier_id, grn.tank_id, qty, qty, isBitumen ? 'MT' : 'kg',
            grn.landed_cost_per_unit, grn.created_at, result]
        );
      }
    } else if (req.kind === 'production') {
      const batch = row('SELECT * FROM production_batches WHERE id = ?', [req.ref_id]);
      if (!batch) throw new Error('The production batch for this QC request no longer exists.');
      if (batch.status !== QC_TAG) throw new Error(`${batch.batch_no} is no longer waiting for QC (it is ${String(batch.status).toLowerCase()}).`);
      if (req.stock_posted) {
        // Old-flow batch: its output is already in the tank. Rejecting takes it back out, if it is still there.
        if (!approved) {
          const tank = row('SELECT * FROM tanks WHERE id = ?', [batch.output_tank_id]);
          if (!tank || tank.current_mt + 1e-9 < batch.finished_qty_mt) {
            throw new Error(`Only ${(tank ? tank.current_mt : 0).toFixed(2)} MT is left in ${tank ? tank.name : 'the output tank'}; part of ${batch.batch_no} may already be dispatched. Record a sales return for it, then reject.`);
          }
          run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [batch.finished_qty_mt, tank.id]);
        }
      } else if (approved) {
        const tank = row('SELECT * FROM tanks WHERE id = ?', [batch.output_tank_id]);
        if (!tank) throw new Error('The output tank for this batch no longer exists.');
        const free = tank.capacity_mt - tank.current_mt;
        if (free + 1e-9 < batch.finished_qty_mt) {
          throw new Error(`${tank.name} has only ${free.toFixed(1)} MT free for ${batch.finished_qty_mt.toFixed(2)} MT. Make room before approving.`);
        }
        run('UPDATE tanks SET current_mt = current_mt + ? WHERE id = ?', [batch.finished_qty_mt, tank.id]);
      }
      run('UPDATE production_batches SET status = ?, qc_status = ? WHERE id = ?',
        [approved ? 'Done' : 'QC fail', approved ? 'Pass' : 'Fail', batch.id]);
    } else {
      throw new Error('Unknown QC request type.');
    }

    run(
      `UPDATE qc_requests SET status = ?, remarks = ?, file_name = ?, file_type = ?, file_size = ?, file_key = ?,
         decided_by = ?, decided_at = ? WHERE id = ?`,
      [decision, remarks, fileName, payload.fileType || '', Number(payload.fileSize) || 0, payload.fileKey || '',
        payload.decidedBy || '', nowStamp(), req.id]
    );
    return { ok: true, qcNo: req.qc_no, status: decision };
  });
}

export const getQcFile = (id) => row('SELECT file_key, file_name FROM qc_requests WHERE id = ?', [Number(id)]);
