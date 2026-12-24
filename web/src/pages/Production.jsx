// New production batch, for Line 1 (emulsion) and Line 2 (PMB).
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MATERIALS, materialInfo } from '../../../shared/plant.js';
import { post, url, useAction, useApi } from '../api.js';
import { formatINR, formatMoney, formatNum, num } from '../format.js';
import { useSession } from '../session.js';
import { Badge, Field, Loaded, PageHeader, percentOf, toast } from '../ui.jsx';
import { TankBar, isLow } from './plantParts.jsx';

const LINES = {
  'Line 1': {
    tab: 'Line 1 · Bitumen Emulsion', gradeLabel: 'Emulsion grade', grades: ['RS', 'MS', 'SS'], output: 'finished_emulsion', store: 'chemical', bitumenTemp: 142,
    inputs: ['Water', 'Emulsifier', 'Acid', 'Latex'], inputsTitle: 'Water, emulsifier & chemicals', addLabel: 'chemical', costLabel: 'Water, emulsifier, chemicals',
    qcLabel: 'QC (residue, viscosity, sieve)'
  },
  'Line 2': {
    tab: 'Line 2 · PMB', gradeLabel: 'PMB grade', grades: ['PMB 40', 'PMB 70', 'PMB 120'], output: 'finished_pmb', store: 'polymer', bitumenTemp: 175,
    inputs: ['Polymer', 'Extender oil', 'Stabiliser'], inputsTitle: 'Polymer & additives', addLabel: 'additive', costLabel: 'Polymer, additives',
    qcLabel: 'QC (softening pt, elastic recovery)'
  }
};
const ADDITIVES = MATERIALS.filter((m) => m.name !== 'Bitumen');
const rateText = (rate) => (rate > 0 && rate < 1 ? formatMoney(rate) : formatINR(rate)); // water costs ₹ 0.25 per litre

// The line, and the draft being edited, are kept while the user looks at other pages.
export default function Production() {
  const { memory } = useSession();
  const [params] = useSearchParams();
  if (LINES[params.get('line')]) memory.batch = { line: params.get('line'), draftId: params.get('draft') };
  const { line, draftId } = memory.batch || { line: 'Line 1', draftId: null };
  const q = useApi(url('/batches/form', { line, draftId }));
  return <Loaded q={q}>{(data) => <Batch key={q.version} data={data} line={line} />}</Loaded>;
}

function startForm({ draft, draftMaterials, tanks }, line) {
  const { bitumenTemp, inputs, output } = LINES[line];
  const text = (value) => String(value ?? '');
  const first = (category) => text(tanks.find((t) => t.category === category)?.id);
  const names = draftMaterials.length ? draftMaterials.map((m) => ({ material: m.material, qty: text(m.qty) })) : inputs.map((material) => ({ material, qty: '0' }));
  const rows = names.map((r, i) => ({ ...r, id: i }));
  if (!draft) {
    return {
      grade: '', outputTankId: first(output), bitumenTankId: first('bitumen'), bitumenQty: '', bitumenTemp: text(bitumenTemp),
      soapPh: '2.4', blendTemp: '180', mixTime: '90', finishedQty: '', time: '', remarks: '', rows
    };
  }
  return {
    grade: text(draft.grade), outputTankId: text(draft.output_tank_id), bitumenTankId: text(draft.bitumen_tank_id), bitumenQty: text(draft.bitumen_qty_mt || ''),
    bitumenTemp: text(draft.bitumen_temp_c), soapPh: text(draft.soap_ph), blendTemp: text(draft.blending_temp_c), mixTime: text(draft.mixing_time_min),
    finishedQty: text(draft.finished_qty_mt || ''), time: [draft.start_time, draft.end_time].filter(Boolean).join(' – '), remarks: text(draft.remarks), rows
  };
}

function Batch({ data, line }) {
  const navigate = useNavigate();
  const { tanks, recentEntries, nextBatchNo, fifoRates, bitumenTankLots, draft } = data;
  const setup = LINES[line];
  const isEmulsion = line === 'Line 1';
  const [form, setForm] = useState(() => startForm(data, line));
  const [busy, run] = useAction({ once: true, onError: (err) => toast(`Batch was not saved: ${err.message}`, 'error') });
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  const setRow = (id, change) => setForm({ ...form, rows: form.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) });
  const blank = (toLine) => navigate(url('/production', { line: toLine }));

  // Rates come from the oldest lot in stock. This is a preview: the server takes the lots and works out the cost.
  const lotOf = (material) => {
    const lot = fifoRates[material];
    return lot ? { lotNo: lot.lot_no, rate: lot.landed_rate } : { lotNo: 'Auto', rate: 0 };
  };
  const bitumenLot = bitumenTankLots[form.bitumenTankId] ? { lotNo: bitumenTankLots[form.bitumenTankId].lot_no, rate: bitumenTankLots[form.bitumenTankId].landed_rate } : lotOf('Bitumen');
  const items = form.rows.map((r) => {
    const lot = lotOf(r.material);
    return { ...r, qty: num(r.qty), typed: r.qty, unit: r.material ? materialInfo(r.material).unit : '', ...lot, cost: num(r.qty) * lot.rate };
  });
  const bitumenQty = num(form.bitumenQty);
  const finishedQty = num(form.finishedQty);
  const bitumenCost = bitumenQty * bitumenLot.rate;
  const additivesCost = items.reduce((s, it) => s + it.cost, 0);
  const totalCost = bitumenCost + additivesCost;
  const costPerMt = finishedQty > 0 ? totalCost / finishedQty : 0;
  const inputKg = bitumenQty * 1000 + items.reduce((s, it) => s + it.qty, 0);
  const share = (kg) => (inputKg > 0 ? (kg / inputKg) * 100 : 0);
  const polymerKg = items.filter((it) => it.material === 'Polymer').reduce((s, it) => s + it.qty, 0);

  const save = (isSubmit) => run(async () => {
    if (isSubmit && (!form.grade || bitumenQty <= 0 || finishedQty <= 0)) {
      toast('Please select a grade and enter Bitumen & Finished quantities > 0.', 'error');
      return false;
    }
    const used = items.filter((it) => it.qty > 0);
    if (used.some((it) => !it.material)) {
      toast('One row has a quantity but no material. Choose the material or clear the quantity.', 'error');
      return false;
    }
    const [startTime = '', endTime = ''] = form.time.split(/[-–]/).map((s) => s.trim());
    const saved = await post('/batches', {
      isSubmit, draftId: draft?.id ?? null, line, grade: form.grade, outputTankId: Number(form.outputTankId), bitumenTankId: Number(form.bitumenTankId),
      bitumenQty, bitumenTemp: num(form.bitumenTemp), soapPh: isEmulsion ? num(form.soapPh) : 0, blendTemp: isEmulsion ? 0 : num(form.blendTemp), mixTime: isEmulsion ? 0 : num(form.mixTime),
      finishedQty, startTime, endTime, remarks: form.remarks.trim(), totalCost, costPerMt, bitumenLotNo: bitumenLot.lotNo, bitumenRate: bitumenLot.rate, bitumenCost,
      items: used.map(({ material, lotNo, qty, unit, rate, cost }) => ({ material, lotNo, qty, unit, rate, cost }))
    });
    toast(isSubmit ? `${saved.batchNo} sent to QC (${saved.qcNo}). Raw material is deducted; finished stock is added once QC approves.` : `${saved.batchNo} saved as draft.`, 'success');
    blank(line);
  });

  const gap = { marginTop: 12 };
  const tall = { minHeight: 40 };
  return (
    <>
      <PageHeader title="New production batch" subtitle="Fields adapt to the selected production line. Tablet-friendly." />
      <div className="tab-bar">
        {Object.entries(LINES).map(([id, l]) => <button key={id} type="button" className={`tab-btn ${id === line ? 'active' : ''}`} data-line={id} onClick={() => blank(id)}>{l.tab}</button>)}
      </div>

      <div className="workspace-split">
        <div className="card">
          <form id="batch-form" onSubmit={(e) => { e.preventDefault(); save(true); }}>
            <div className="form-section">
              <h3 className="section-title">1. Batch details</h3>
              <div className="form-grid-3">
                <Field label="Batch no. (auto)"><input type="text" id="b-no" value={draft ? draft.batch_no : nextBatchNo} readOnly /></Field>
                <Field label={setup.gradeLabel}><select id="b-grade" required {...bind('grade')}><option value="">Select grade</option>{setup.grades.map((g) => <option key={g}>{g}</option>)}</select></Field>
                <Field label="Output tank">
                  <select id="b-out-tank" required {...bind('outputTankId')}>{tanks.filter((t) => t.category === setup.output).map((t) => <option key={t.id} value={t.id}>{t.name} ({Math.round((t.current_mt / t.capacity_mt) * 100)}%)</option>)}</select>
                </Field>
              </div>
            </div>

            <div className="form-section">
              <h3 className="section-title">2. Raw material used</h3>
              <div className="form-grid-3">
                <Field label="Bitumen source tank">
                  <select id="b-bit-tank" required {...bind('bitumenTankId')}>{tanks.filter((t) => t.category === 'bitumen').map((t) => <option key={t.id} value={t.id}>{t.name} ({formatNum(t.current_mt, 1)} MT)</option>)}</select>
                </Field>
                <Field label="Bitumen qty (MT)"><input type="number" step="0.01" min="0" id="b-bit-qty" placeholder="0.00" required {...bind('bitumenQty')} /></Field>
                <Field label="Bitumen temp (°C)"><input type="number" step="1" id="b-bit-temp" {...bind('bitumenTemp')} /></Field>
              </div>
              {isEmulsion ? (
                <div className="form-grid-3" style={gap}><Field label="Soap solution pH"><input type="number" step="0.1" id="b-soap-ph" {...bind('soapPh')} /></Field></div>
              ) : (
                <div className="form-grid-2" style={gap}>
                  <Field label="Blending temp (°C)"><input type="number" step="1" id="b-blend-temp" {...bind('blendTemp')} /></Field>
                  <Field label="Mixing time (min)"><input type="number" step="1" id="b-mix-time" {...bind('mixTime')} /></Field>
                </div>
              )}
            </div>

            <div className="form-section">
              <h3 className="section-title">3. {setup.inputsTitle}</h3>
              <div className="table-wrap">
                <table id="inputs-table">
                  <thead><tr><th>Input</th><th style={{ width: 110 }}>Qty</th><th style={{ width: 70 }}>Unit</th><th>Lot (FIFO)</th><th>Rate (₹)</th><th>Cost (₹)</th></tr></thead>
                  <tbody id="inputs-tbody">
                    {items.map((it) => (
                      <tr key={it.id}>
                        <td>
                          <select className="inp-mat" aria-label="Material" style={tall} value={it.material} onChange={(e) => setRow(it.id, { material: e.target.value })}>
                            <option value="">Choose material</option>
                            {/* Older drafts may hold a name that is not in the list: keep it visible so it can be corrected. */}
                            {it.material && !ADDITIVES.some((m) => m.name === it.material) && <option>{it.material}</option>}
                            {ADDITIVES.map((m) => <option key={m.name}>{m.name}</option>)}
                          </select>
                        </td>
                        <td><input type="number" step="0.01" min="0" className="inp-qty" aria-label="Quantity" style={tall} value={it.typed} onChange={(e) => setRow(it.id, { qty: e.target.value })} /></td>
                        <td className="inp-unit">{it.unit}</td>
                        <td><code className="inp-lot">{it.lotNo}</code></td>
                        <td className="inp-rate">{rateText(it.rate)}</td>
                        <td className="inp-cost">{formatINR(it.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
                <button type="button" className="btn btn-outline btn-sm" id="add-chem-btn" onClick={() => setForm({ ...form, rows: [...form.rows, { id: form.rows.length, material: '', qty: '0' }] })}>+ Add {setup.addLabel}</button>
                <span className="page-subtitle" id="auto-pct-label">{isEmulsion ? `Bitumen % in emulsion: ${share(bitumenQty * 1000).toFixed(1)}%` : `Polymer % in PMB: ${share(polymerKg).toFixed(2)}%`}</span>
              </div>
            </div>

            <div className="form-section">
              <h3 className="section-title">4. Output</h3>
              <div className="form-grid-3">
                <Field label="Finished qty (MT)"><input type="number" step="0.01" min="0" id="b-fin-qty" placeholder="0.00" required {...bind('finishedQty')} /></Field>
                <Field label="Start – End time"><input type="text" id="b-time" placeholder="hh:mm – hh:mm" {...bind('time')} /></Field>
                <Field label={setup.qcLabel}><input type="text" id="b-qc-note" value="Sent to QC on submit" readOnly /></Field>
              </div>
              <Field label="Remarks" style={gap}><textarea id="b-remarks" rows={2} placeholder="Optional shift / process remarks" {...bind('remarks')} /></Field>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-outline" id="save-draft-btn" data-once disabled={busy} onClick={() => save(false)}>Save draft</button>
              <button type="submit" className="btn btn-primary" id="submit-batch-btn" disabled={busy}>Submit batch &amp; send to QC</button>
              {draft && <button type="button" className="btn btn-outline" id="cancel-draft-btn" onClick={() => blank(line)}>New Blank</button>}
            </div>
          </form>
        </div>

        <div className="side-stack">
          <div className="card">
            <h3 className="card-title">Live tank levels</h3>
            {tanks.filter((t) => ['bitumen', setup.store, setup.output].includes(t.category)).map((t) => <TankBar key={t.id} tank={t}>{percentOf(t)}%{isLow(t) && ' · LOW'}</TankBar>)}
          </div>

          <div className="card">
            <h3 className="card-title">Batch cost (auto)</h3>
            <div className="cost-row"><span>Bitumen</span><strong id="cost-bitumen">{formatINR(bitumenCost)}</strong></div>
            <div className="cost-row"><span>{setup.costLabel}</span><strong id="cost-additives">{formatINR(additivesCost)}</strong></div>
            <div className="cost-row total"><span>Total raw material</span><span id="cost-total">{formatINR(totalCost)}</span></div>
            <div className="cost-row" style={{ borderBottom: 'none' }}><span>Cost per MT output</span><strong id="cost-per-mt">{formatINR(costPerMt)}</strong></div>
            <p className="page-subtitle" style={{ marginTop: 8 }}>Rates come automatically from oldest available lots (FIFO).</p>
            <p className="page-subtitle" style={{ marginTop: 6 }}>On submit, raw material is taken from stock and the batch goes to QC. Finished output is added to the output tank only after QC approves it.</p>
          </div>

          <div className="card">
            <h3 className="card-title">My last entries ({line})</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Batch</th><th>Grade</th><th>Status</th></tr></thead>
                <tbody>
                  {recentEntries.map((b) => (
                    <tr key={b.id} className="clickable-row" data-draft-id={b.id} data-status={b.status} onClick={() => { if (b.status === 'Draft') navigate(url('/production', { line, draft: b.id })); }}>
                      <td><strong>{b.batch_no.slice(-6)}</strong></td>
                      <td>{b.grade || '—'}</td>
                      <td><Badge tone={{ Done: 'success', Draft: 'neutral', 'QC fail': 'danger' }[b.status] || 'warning'}>{b.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="page-subtitle" style={{ marginTop: 8 }}>Click a Draft row to resume editing.</p>
          </div>
        </div>
      </div>
    </>
  );
}
