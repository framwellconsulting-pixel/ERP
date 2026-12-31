// Production batches.
import { rows, row, run, transaction } from '../storage/db.js';
import { BITUMEN, QC_TAG, MATERIALS, MAX, checkNumber, fieldText, batchInputKg, materialInfo, lineInfo, readOutput, round2, qtyText, nowStamp, nextDocNo, yearly } from './common.js';
import { tankSpace, spaceError, oldestLot, fifoDraw } from './stock.js';
import { insertQcRequest } from './qc.js';
import { checkMayFinish } from './corrections.js';
import { containersOf, saveContainers, usedSizes, withContainers } from './containers.js';

const nextBatchNo = () => nextDocNo('production_batches', 'batch_no', yearly('B'), 1242);

export function getBatchContext(asked, draftId) {
  const line = String(asked);
  const tanks = rows('SELECT * FROM tanks ORDER BY id');
  // Every open draft, then the last five submitted batches.
  const recentEntries = rows("SELECT id, batch_no, grade, status, reopened_by FROM production_batches WHERE line = ? AND status = 'Draft' ORDER BY id DESC", [line])
    .concat(rows("SELECT id, batch_no, grade, status, reopened_by FROM production_batches WHERE line = ? AND status != 'Draft' ORDER BY id DESC LIMIT 5", [line]));
  const fifoRates = {};
  MATERIALS.forEach((m) => { fifoRates[m.name] = m.purchasable ? oldestLot(m.name) : { lot_no: '—', landed_rate: m.defaultRate }; });
  const bitumenTankLots = {};
  tanks.filter((tank) => tank.category === 'bitumen').forEach((tank) => {
    bitumenTankLots[tank.id] = oldestLot(BITUMEN, tank.id);
  });

  const draft = draftId
    ? row('SELECT * FROM production_batches WHERE id = ? AND status = ?', [Number(draftId), 'Draft'])
    : null;
  const draftMaterials = draft
    ? rows('SELECT * FROM batch_materials WHERE batch_id = ? AND material != ?', [draft.id, BITUMEN])
    : [];

  const grades = rows('SELECT grade FROM products WHERE line = ? GROUP BY grade ORDER BY MIN(id)', [line]).map((p) => p.grade);

  return { tanks, grades, containerSizes: usedSizes(), draftContainers: draft ? containersOf(draft.id) : [], recentEntries, nextBatchNo: nextBatchNo(), fifoRates, bitumenTankLots, draft, draftMaterials };
}

// Checks a batch before it is submitted. Returns one entry per material, so two rows of the same material
// are checked against the stock together, and the yield.
function checkBatch(payload) {
  const bitumenQty = Number(payload.bitumenQty);
  const { finishedQty } = payload;
  if (!(bitumenQty > 0)) throw new Error('Enter the bitumen quantity; it must be more than 0.');
  if (!row('SELECT 1 AS x FROM products WHERE line = ? AND grade = ?', [payload.line, payload.grade])) {
    throw new Error(`Select a grade that is made on ${payload.line}.`);
  }
  const byMaterial = {};
  (payload.items || []).forEach((item) => {
    const qty = checkNumber(item.qty, `The quantity of ${item.material || 'the material'}`, MAX.orderQty);
    if (qty === 0) return;
    const name = fieldText(item.material, 'The material', 60);
    if (!name) throw new Error('One row has a quantity but no material. Choose the material or clear the quantity.');
    const info = MATERIALS.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (!info) throw new Error(`"${name}" is not in the material list.`);
    if (info.name === BITUMEN) throw new Error('Enter bitumen in the "Bitumen qty" field, not as an additive.');
    if (item.unit && item.unit !== info.unit) throw new Error(`${info.name} is kept in ${info.unit}. Enter its quantity in ${info.unit}.`);
    const entry = byMaterial[info.name] || (byMaterial[info.name] = { material: info.name, unit: info.unit, qty: 0, lotNo: item.lotNo });
    entry.qty += qty;
  });
  if (payload.outputError) throw new Error(payload.outputError);
  if (!(finishedQty > 0)) throw new Error('The output comes to less than 1 kg. Check the containers.');
  const items = Object.values(byMaterial);
  const inputKg = batchInputKg(bitumenQty, items);
  if (finishedQty * 1000 > inputKg + 1e-6) {
    throw new Error(`Finished quantity (${qtyText(finishedQty)} MT) is more than the raw material used (${qtyText(inputKg / 1000)} MT). Check the quantities.`);
  }
  return { items, yieldPct: round2((finishedQty * 100000) / inputKg) };
}

// The readings and remarks, for a draft too. A blank reading is 0.
function readingsOf(sent) {
  const time = (value, what) => {
    const text = fieldText(value, what, 20);
    if (sent.isSubmit && text && !/^([01]?\d|2[0-3])[:.][0-5]\d$/.test(text)) throw new Error(`${what} must be a time such as 14:30, or left empty.`);
    return text;
  };
  const figure = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0); // a preview: the server works out the cost of a submitted batch
  return {
    grade: fieldText(sent.grade, 'The grade', 80),
    bitumenQty: checkNumber(sent.bitumenQty, 'The bitumen quantity', MAX.goodsMt),
    bitumenTemp: checkNumber(sent.bitumenTemp, 'The bitumen temperature', MAX.tempC),
    soapPh: checkNumber(sent.soapPh, 'The soap solution pH', MAX.ph),
    blendTemp: checkNumber(sent.blendTemp, 'The blending temperature', MAX.tempC),
    mixTime: checkNumber(sent.mixTime, 'The mixing time in minutes', MAX.minutes),
    startTime: time(sent.startTime, 'The start time'),
    endTime: time(sent.endTime, 'The end time'),
    remarks: fieldText(sent.remarks, 'The remarks', 500),
    outputTankId: Number(sent.outputTankId) || null,
    bitumenTankId: Number(sent.bitumenTankId) || null,
    totalCost: figure(sent.totalCost), costPerMt: figure(sent.costPerMt), bitumenRate: figure(sent.bitumenRate), bitumenCost: figure(sent.bitumenCost)
  };
}

const draftItems = (items) => (items || []).map((it) => ({
  material: fieldText(it.material, 'The material', 60), lotNo: fieldText(it.lotNo, 'The lot number', 60), unit: fieldText(it.unit, 'The unit', 10),
  qty: checkNumber(it.qty, 'The quantity of a material', MAX.orderQty), rate: Number(it.rate) || 0, cost: Number(it.cost) || 0
}));

// An older draft holds a quantity but no containers. It stays until containers replace it.
function oldDraftQty(draftId) {
  const draft = row('SELECT finished_qty_mt FROM production_batches WHERE id = ?', [draftId]);
  return draft && !readOutput(containersOf(draftId)).finishedQty ? draft.finished_qty_mt : 0;
}

export function saveBatch(sent) {
  if (!lineInfo(sent.line)) throw new Error('Choose one of the production lines.');
  const typed = sent.containers ?? [];
  if (!Array.isArray(typed) || typed.some((c) => !c || typeof c !== 'object')) throw new Error('The output must be a list of container sizes and counts.');
  // The finished quantity is what the containers add up to, whatever total the browser sends.
  const filled = readOutput(typed);
  const payload = { ...sent, ...readingsOf(sent), finishedQty: filled.finishedQty, outputError: filled.error };
  const stamp = nowStamp();
  // A submitted batch waits for QC: finished goods reach the output tank only on QC approval.
  const status = payload.isSubmit ? QC_TAG : 'Draft';
  const qcStatus = 'Pending';
  return transaction(() => {
    const draftId = payload.draftId ? Number(payload.draftId) : null;
    let batchId = draftId;
    let draft = null;
    const checked = payload.isSubmit ? checkBatch(payload) : { items: draftItems(payload.items), yieldPct: 0 };

    if (draftId) {
      if (!payload.isSubmit) payload.finishedQty = payload.finishedQty || oldDraftQty(draftId);
      draft = row('SELECT * FROM production_batches WHERE id = ? AND status = ?', [draftId, 'Draft']);
      if (!draft) throw new Error('This draft has already been submitted. Open the page again to start a new batch.');
      checkMayFinish(draft, draft.batch_no, payload.role);
      if (payload.draftEdits !== undefined && Number(payload.draftEdits) !== draft.edits) {
        throw new Error(`${draft.batch_no} was changed by someone else since you opened it. Open it again to see the new figures.`);
      }
      // The operator who started the batch stays on it, whoever submits it. It counts on the day it is submitted; a corrected batch keeps its day.
      run(
        `UPDATE production_batches SET line=?, grade=?, output_tank_id=?, bitumen_tank_id=?, bitumen_qty_mt=?,
          bitumen_temp_c=?, soap_ph=?, blending_temp_c=?, mixing_time_min=?, finished_qty_mt=?, start_time=?,
          end_time=?, qc_status=?, total_raw_cost=?, cost_per_mt=?, yield_pct=?, remarks=?, status=?, edits = edits + 1,
          created_at = CASE WHEN ? THEN ? ELSE created_at END
          WHERE id=?`,
        [
          payload.line, payload.grade || '', payload.outputTankId, payload.bitumenTankId, payload.bitumenQty,
          payload.bitumenTemp, payload.soapPh, payload.blendTemp, payload.mixTime, payload.finishedQty,
          payload.startTime, payload.endTime, qcStatus, payload.totalCost, payload.costPerMt,
          checked.yieldPct, payload.remarks, status, payload.isSubmit && !draft.reopened_by, stamp, draftId
        ]
      );
      run('DELETE FROM batch_materials WHERE batch_id = ?', [draftId]);
    } else {
      run(
        `INSERT INTO production_batches (batch_no, line, grade, output_tank_id, bitumen_tank_id, bitumen_qty_mt,
          bitumen_temp_c, soap_ph, blending_temp_c, mixing_time_min, finished_qty_mt, start_time, end_time,
          qc_status, total_raw_cost, cost_per_mt, yield_pct, operator_name, remarks, status, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          nextBatchNo(), payload.line, payload.grade || '', payload.outputTankId, payload.bitumenTankId,
          payload.bitumenQty, payload.bitumenTemp, payload.soapPh, payload.blendTemp, payload.mixTime,
          payload.finishedQty, payload.startTime, payload.endTime, qcStatus, payload.totalCost,
          payload.costPerMt, checked.yieldPct, payload.operatorName || 'Operator', payload.remarks,
          status, stamp
        ]
      );
      batchId = row('SELECT last_insert_rowid() AS id').id;
    }

    saveContainers(batchId, payload.isSubmit ? filled.containers : typed);

    const addMaterial = (material, lotNo, qty, unit, rate, cost, drawn = null) => run(
      'INSERT INTO batch_materials (batch_id, material, lot_no, qty, unit, rate, cost, drawn_qty) VALUES (?,?,?,?,?,?,?,?)',
      [batchId, material, lotNo, qty, unit, rate, cost, drawn]
    );

    if (!payload.isSubmit) {
      // A draft only records what the operator has entered so far; no stock moves.
      addMaterial(BITUMEN, payload.bitumenLotNo, payload.bitumenQty, 'MT', payload.bitumenRate, payload.bitumenCost);
      checked.items.forEach((item) => addMaterial(item.material, item.lotNo || '', item.qty, item.unit || '', item.rate || 0, item.cost || 0));
      return { batchId, batchNo: batchNoOf(batchId), qcRequestId: null, qcNo: null };
    }

    const source = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.bitumenTankId, 'bitumen']);
    const output = row('SELECT * FROM tanks WHERE id = ? AND category = ?', [payload.outputTankId, lineInfo(payload.line)?.output]);
    if (!source || source.current_mt + 1e-9 < payload.bitumenQty) {
      throw new Error('The selected bitumen tank does not have enough stock.');
    }
    if (!output) throw new Error(`Select an output tank for ${payload.line}.`);
    const outSpace = tankSpace(output);
    if (outSpace.free + 1e-9 < payload.finishedQty) {
      throw spaceError(outSpace, payload.finishedQty, 'The selected output tank does not have enough free capacity. It');
    }

    const bitumen = fifoDraw(BITUMEN, payload.bitumenQty, { tankId: payload.bitumenTankId, preferredLot: payload.bitumenLotNo });
    if (bitumen.short > 1e-6) {
      throw new Error(`${source.name} has only ${bitumen.available.toFixed(2)} MT of QC-accepted bitumen; ${Number(payload.bitumenQty).toFixed(2)} MT is needed.`);
    }
    const additives = [];
    let waterCost = 0;
    checked.items.forEach((item) => {
      if (item.material === 'Water') {
        // Water is a plant utility: no lot and no stock, charged at a fixed rate.
        const rate = materialInfo('Water').defaultRate;
        waterCost = round2(item.qty * rate);
        addMaterial('Water', '—', item.qty, item.unit, rate, waterCost);
        return;
      }
      const draw = fifoDraw(item.material, item.qty, { preferredLot: item.lotNo });
      if (draw.short > 1e-6) {
        throw new Error(`Only ${Math.round(draw.available)} ${item.unit} of QC-accepted ${item.material} is in stock; ${item.qty} ${item.unit} is needed.`);
      }
      additives.push({ item, draws: draw.draws });
    });

    // Raw material is used up now, lot by lot; the finished output is added when QC approves.
    let totalCost = waterCost;
    const consume = ({ lot, take }, material) => {
      const cost = round2(take * lot.landed_rate);
      totalCost += cost;
      addMaterial(material, lot.lot_no, Math.round(take * 10000) / 10000, lot.unit, lot.landed_rate, cost, take);
      run('UPDATE raw_material_lots SET remaining_qty = remaining_qty - ? WHERE id = ?', [take, lot.id]);
      // These lots are in kg, or litres for diesel; their tanks hold thousands of that.
      if (material !== BITUMEN && lot.tank_id) {
        run('UPDATE tanks SET current_mt = MAX(current_mt - ?, 0) WHERE id = ?', [lot.unit === 'MT' ? take : take / 1000, lot.tank_id]);
      }
    };
    bitumen.draws.forEach((d) => consume(d, BITUMEN));
    run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [bitumen.draws.reduce((s, d) => s + d.take, 0), payload.bitumenTankId]);
    additives.forEach(({ item, draws }) => draws.forEach((d) => consume(d, item.material)));

    // The cost sheet is what the lots actually cost, which can differ from the form's preview when a lot ran out.
    totalCost = round2(totalCost);
    run('UPDATE production_batches SET total_raw_cost = ?, cost_per_mt = ? WHERE id = ?',
      [totalCost, payload.finishedQty > 0 ? round2(totalCost / payload.finishedQty) : 0, batchId]);

    const qc = insertQcRequest('production', batchId, (draft?.reopened_by && draft.operator_name) || payload.operatorName || 'Operator', stamp);
    return { batchId, batchNo: batchNoOf(batchId), qcRequestId: qc.id, qcNo: qc.qcNo };
  });
}

const batchNoOf = (id) => row('SELECT batch_no FROM production_batches WHERE id = ?', [id]).batch_no;

export function getBatchDetails(id) {
  const batch = row('SELECT * FROM production_batches WHERE id = ?', [Number(id)]);
  return {
    batch: batch && withContainers(batch),
    materials: rows('SELECT * FROM batch_materials WHERE batch_id = ?', [Number(id)])
  };
}
