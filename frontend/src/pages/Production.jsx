// New production batch, for each of the production lines.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { BITUMEN, LINES, MATERIALS, batchInputKg, lineInfo, materialInfo, readOutput } from '../../../shared/plant.js';
import { post, url, useAction, useApi } from '../api.js';
import { containersText, exactQty, formatINR, formatMt, formatNum, formatRate, num } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { isManager, useSession } from '../session.js';
import { Badge, Field, Loaded, PageHeader, percentOf, toast } from '../ui.jsx';
import { CorrectionNote, LockedEntry } from './corrections.jsx';
import { TankBar, isLow } from './plantParts.jsx';
import { PickList, cleanName } from './setupWindows.jsx';

const BLEND = {
  gradeLabel: 'Grade', store: 'polymer', bitumenTemp: 175,
  inputs: ['Polymer', 'Extender oil', 'Stabiliser'], inputsTitle: 'Polymer & additives', addLabel: 'additive', costLabel: 'Polymer, additives',
  qcLabel: 'QC (softening pt, elastic recovery)'
};
// What the form shows for each line, next to the facts in shared/plant.js.
const SETUP = {
  'Line 1': {
    gradeLabel: 'Emulsion grade', store: 'chemical', bitumenTemp: 142,
    inputs: ['Water', 'Emulsifier', 'Acid', 'Latex'], inputsTitle: 'Water, emulsifier & chemicals', addLabel: 'chemical', costLabel: 'Water, emulsifier, chemicals',
    qcLabel: 'QC (residue, viscosity, sieve)'
  },
  'Line 2': { ...BLEND, gradeLabel: 'PMB grade' },
  'Line 3': BLEND
};
const additives = () => MATERIALS.filter((m) => m.name !== BITUMEN);

// The line, and the draft being edited, are kept while the user looks at other pages.
export default function Production() {
  const { user, memory } = useSession();
  const [params] = useSearchParams();
  if (lineInfo(params.get('line'))) memory.batch = { line: params.get('line'), draftId: params.get('draft') };
  const { line, draftId } = memory.batch || { line: 'Line 1', draftId: null };
  const q = useApi(url('/batches/form', { line, draftId }));
  const navigate = useNavigate();
  const blank = (toLine) => navigate(url('/production', { line: toLine }));
  return (
    <Loaded q={q}>
      {(data) => (
        <>
          <PageHeader title="New production batch" subtitle="Fields adapt to the selected production line. Tablet-friendly." />
          <div className="tab-bar">
            {LINES.map((l) => <button key={l.id} type="button" className={`tab-btn ${l.id === line ? 'active' : ''}`} data-line={l.id} onClick={() => blank(l.id)}>{l.id} · {l.title}</button>)}
          </div>
          {data.grades.length && data.tanks.some((t) => t.category === lineInfo(line).output)
            ? data.draft?.reopened_by && !isManager(user) ? <LockedEntry draft={data.draft} isBatch onNew={() => blank(line)} /> : <Batch key={q.version} data={data} refresh={q.refresh} line={line} blank={blank} />
            : <div className="card" id="line-not-set-up"><h3 className="card-title">{line} is not set up yet</h3><p className="page-subtitle">It needs a product and a storage tank before a batch can be entered. {isManager(user) ? 'Add them in Plant Setup.' : 'Ask the Manager or the Owner to add them in Plant Setup.'}</p>{isManager(user) && <button type="button" className="btn btn-primary btn-sm" id="open-setup" onClick={() => navigate('/setup')}>Open Plant Setup</button>}</div>}
        </>
      )}
    </Loaded>
  );
}

const NO_CONTAINER = { capacityKg: '', count: '' };

function startForm({ draft, draftMaterials, draftContainers, tanks }, line) {
  const known = SETUP[line].inputs.filter((name) => MATERIALS.some((m) => m.name === name));
  const inputs = known.length > 1 ? known : [...known, '']; // a plant with its own materials starts with an empty row
  const text = (value) => String(value ?? '');
  const first = (category) => text(tanks.find((t) => t.category === category)?.id);
  const names = draftMaterials.length ? draftMaterials.map((m) => ({ material: m.material, qty: text(m.qty) })) : inputs.map((material) => ({ material, qty: '0' }));
  const rows = names.map((r, i) => ({ ...r, id: i }));
  if (!draft) {
    return {
      grade: '', outputTankId: first(lineInfo(line).output), bitumenTankId: first('bitumen'), bitumenQty: '', bitumenTemp: '',
      // Readings are never filled in for the operator: QC could not tell them from measured ones.
      soapPh: '', blendTemp: '', mixTime: '', containers: [{ ...NO_CONTAINER, id: 0 }], time: '', remarks: '', rows
    };
  }
  return {
    grade: text(draft.grade), outputTankId: text(draft.output_tank_id), bitumenTankId: text(draft.bitumen_tank_id), bitumenQty: text(draft.bitumen_qty_mt || ''),
    bitumenTemp: text(draft.bitumen_temp_c || ''), soapPh: text(draft.soap_ph || ''), blendTemp: text(draft.blending_temp_c || ''), mixTime: text(draft.mixing_time_min || ''),
    containers: (draftContainers.length ? draftContainers : [NO_CONTAINER]).map((c, id) => ({ id, capacityKg: text(c.capacityKg), count: text(c.count) })),
    time: [draft.start_time, draft.end_time].filter(Boolean).join(' – '), remarks: text(draft.remarks), rows
  };
}

function Batch({ data, refresh, line, blank }) {
  const navigate = useNavigate();
  const { tanks, grades, containerSizes, recentEntries, nextBatchNo, fifoRates, bitumenTankLots, draft } = data;
  const setup = SETUP[line];
  const { name, output, soap } = lineInfo(line);
  const [form, setForm] = useState(() => startForm(data, line));
  const kept = useKept(`batch ${line} ${draft?.id ?? 'new'}`, form, setForm);
  const [busy, run] = useAction({ once: true, onError: (err) => toast(`Batch was not saved: ${err.message}`, 'error') });
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  const setRow = (id, change) => setForm({ ...form, rows: form.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) });

  // Rates come from the oldest lot in stock. This is a preview: the server takes the lots and works out the cost.
  const lotOf = (material) => {
    const lot = fifoRates[material];
    return lot ? { lotNo: lot.lot_no, rate: lot.landed_rate } : { lotNo: 'Auto', rate: 0 };
  };
  const bitumenLot = bitumenTankLots[form.bitumenTankId] ? { lotNo: bitumenTankLots[form.bitumenTankId].lot_no, rate: bitumenTankLots[form.bitumenTankId].landed_rate } : lotOf(BITUMEN);
  const items = form.rows.map((r) => {
    const lot = lotOf(r.material);
    return { ...r, qty: num(r.qty), typed: r.qty, unit: r.material ? materialInfo(r.material).unit : '', ...lot, cost: num(r.qty) * lot.rate };
  });
  const bitumenQty = num(form.bitumenQty);
  const filled = readOutput(form.containers); // the server works it out again the same way
  const { finishedQty } = filled;
  // A draft from before containers were counted has only a quantity.
  const oldQty = draft && !finishedQty && !readOutput(data.draftContainers).finishedQty ? draft.finished_qty_mt : 0;
  const setContainers = (containers) => setForm({ ...form, containers });
  const setContainer = (id, change) => setContainers(form.containers.map((c) => (c.id === id ? { ...c, ...change } : c)));
  const removeContainer = (id) => setContainers(form.containers.length > 1 ? form.containers.filter((c) => c.id !== id) : [{ ...NO_CONTAINER, id: id + 1 }]);
  // A size that was tapped goes into the first row that has none. If that size still waits for its count, there is nothing to add.
  const addContainer = (capacityKg = '') => {
    if (capacityKg && form.containers.some((c) => num(c.capacityKg) === Number(capacityKg) && !c.count)) return;
    const blank = capacityKg && form.containers.find((c) => !c.capacityKg);
    if (blank) setContainer(blank.id, { capacityKg });
    else setContainers([...form.containers, { capacityKg, count: '', id: Math.max(...form.containers.map((c) => c.id)) + 1 }]);
  };
  const bitumenCost = bitumenQty * bitumenLot.rate;
  const costSum = (list) => list.reduce((s, it) => s + it.cost, 0);
  const fuels = items.filter((it) => materialInfo(it.material).fuel);
  const additivesCost = costSum(items) - costSum(fuels);
  const totalCost = bitumenCost + costSum(items);
  const costPerMt = finishedQty > 0 ? totalCost / finishedQty : 0;
  const inputKg = batchInputKg(bitumenQty, items);
  const share = (kg) => (inputKg > 0 ? (kg / inputKg) * 100 : 0);
  const otherBitumenKg = items.filter((it) => materialInfo(it.material).tank === 'bitumen_other').reduce((s, it) => s + it.qty, 0);
  const polymerKg = items.filter((it) => materialInfo(it.material).tank === 'polymer').reduce((s, it) => s + it.qty, 0);

  const save = (isSubmit) => run(async () => {
    const problem = (!form.grade && 'Select a grade.') || (bitumenQty <= 0 && 'Enter the bitumen quantity.') || filled.error;
    if (isSubmit && problem) {
      toast(problem, 'error');
      return false;
    }
    const used = items.filter((it) => it.qty > 0);
    if (used.some((it) => !it.material)) {
      toast('One row has a quantity but no material. Choose the material or clear the quantity.', 'error');
      return false;
    }
    const [startTime = '', endTime = ''] = form.time.split(/[-–]/).map((s) => s.trim());
    const saved = await post('/batches', {
      isSubmit, draftId: draft?.id ?? null, draftEdits: draft?.edits, line, grade: form.grade, outputTankId: Number(form.outputTankId), bitumenTankId: Number(form.bitumenTankId),
      bitumenQty, bitumenTemp: num(form.bitumenTemp), soapPh: soap ? num(form.soapPh) : 0, blendTemp: soap ? 0 : num(form.blendTemp), mixTime: soap ? 0 : num(form.mixTime),
      containers: form.containers.map(({ capacityKg, count }) => ({ capacityKg, count })), startTime, endTime, remarks: form.remarks.trim(), totalCost, costPerMt, bitumenLotNo: bitumenLot.lotNo, bitumenRate: bitumenLot.rate, bitumenCost,
      items: used.map(({ material, lotNo, qty, unit, rate, cost }) => ({ material, lotNo, qty, unit, rate, cost }))
    });
    kept.clear();
    toast(isSubmit ? `${saved.batchNo} sent to QC (${saved.qcNo}). Raw material is deducted; finished stock is added once QC approves.` : `${saved.batchNo} saved as draft.`, 'success');
    blank(line);
  });

  const gap = { marginTop: 12 };
  const tall = { minHeight: 40 };
  return (
    <div className="workspace-split">
      <div className="card">
        <KeptEntry kept={kept} />
        {draft?.reopened_by && <CorrectionNote draft={draft} isBatch />}
        {/* No submit button in here: with one, Enter in any field would send a half-entered batch to QC. */}
        <form id="batch-form" onSubmit={(e) => { e.preventDefault(); save(true); }}>
          <div className="form-section">
            <h3 className="section-title">1. Batch details</h3>
            <div className="form-grid-3">
              <Field label="Batch no. (auto)"><input type="text" id="b-no" value={draft ? draft.batch_no : nextBatchNo} readOnly /></Field>
              <Field label={setup.gradeLabel}><PickList kind="product" id="b-grade" required blank="Select grade" value={form.grade} options={grades.map((g) => [g, g])} preset={{ line }} nameOf={(f) => cleanName(f.grade)} refresh={refresh} onPick={(grade) => setForm({ ...form, grade })} /></Field>
              <Field label="Output tank">
                <PickList kind="tank" id="b-out-tank" required value={form.outputTankId} options={tanks.filter((t) => t.category === output).map((t) => [t.id, `${t.name} (${Math.round((t.current_mt / t.capacity_mt) * 100)}%)`])} preset={{ category: output }} refresh={refresh} onPick={(outputTankId) => setForm({ ...form, outputTankId })} />
              </Field>
            </div>
          </div>

          <div className="form-section">
            <h3 className="section-title">2. Raw material used</h3>
            <div className="form-grid-3">
              <Field label="Bitumen source tank">
                <PickList kind="tank" id="b-bit-tank" required value={form.bitumenTankId} options={tanks.filter((t) => t.category === 'bitumen').map((t) => [t.id, `${t.name} (${formatNum(t.current_mt, 1)} MT)`])} preset={{ category: 'bitumen' }} refresh={refresh} onPick={(bitumenTankId) => setForm({ ...form, bitumenTankId })} />
              </Field>
              <Field label="Bitumen qty (MT)"><input type="number" step="0.01" min="0" id="b-bit-qty" placeholder="0.00" required {...bind('bitumenQty')} /></Field>
              <Field label="Bitumen temp (°C)"><input type="number" step="1" id="b-bit-temp" required placeholder={`Usually ${setup.bitumenTemp}`} {...bind('bitumenTemp')} /></Field>
            </div>
            {soap ? (
              <div className="form-grid-3" style={gap}><Field label="Soap solution pH"><input type="number" step="0.1" id="b-soap-ph" required placeholder="Usually 2.4" {...bind('soapPh')} /></Field></div>
            ) : (
              <div className="form-grid-2" style={gap}>
                <Field label="Blending temp (°C)"><input type="number" step="1" id="b-blend-temp" required placeholder="Usually 180" {...bind('blendTemp')} /></Field>
                <Field label="Mixing time (min)"><input type="number" step="1" id="b-mix-time" required placeholder="Usually 90" {...bind('mixTime')} /></Field>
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
                        {/* Older drafts may hold a name that is not in the list: keep it visible so it can be corrected. */}
                        <PickList
                          kind="material" className="inp-mat" aria-label="Material" style={tall} blank="Choose material" value={it.material}
                          options={[...new Set([it.material, ...additives().map((m) => m.name)])].filter(Boolean).map((name) => [name, name])}
                          nameOf={(f) => cleanName(f.name)} refresh={refresh} onPick={(material) => setRow(it.id, { material })}
                        />
                      </td>
                      <td><input type="number" step="0.01" min="0" className="inp-qty" aria-label="Quantity" style={tall} value={it.typed} onChange={(e) => setRow(it.id, { qty: e.target.value })} /></td>
                      <td className="inp-unit">{it.unit}</td>
                      <td><code className="inp-lot">{it.lotNo}</code></td>
                      <td className="inp-rate">{formatRate(it.rate)}</td>
                      <td className="inp-cost">{formatINR(it.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-outline btn-sm" id="add-chem-btn" onClick={() => setForm({ ...form, rows: [...form.rows, { id: form.rows.length, material: '', qty: '0' }] })}>+ Add {setup.addLabel}</button>
              <span className="page-subtitle" id="auto-pct-label">{soap ? `Bitumen % in emulsion: ${share(bitumenQty * 1000 + otherBitumenKg).toFixed(1)}%` : `Polymer % in ${name}: ${share(polymerKg).toFixed(2)}%`}</span>
            </div>
            {fuels.length > 0 && <p className="field-hint" id="fuel-note">Diesel is fuel: it counts in the cost, not in the weight or the yield.</p>}
          </div>

          <div className="form-section">
            <h3 className="section-title">4. Output</h3>
            <div id="containers">
              {form.containers.map((c, i) => {
                const { finishedQty: rowMt } = readOutput([c]);
                return (
                  <div key={c.id} className="container-row">
                    <Field label={i ? 'Capacity (kg)' : 'Container capacity (kg)'}><input type="number" className="ct-capacity" min="0" step="any" inputMode="decimal" value={c.capacityKg} onChange={(e) => setContainer(c.id, { capacityKg: e.target.value })} /></Field>
                    <span className="ct-sign">×</span>
                    <Field label="No. of containers"><input type="number" className="ct-count" min="0" step="1" inputMode="numeric" value={c.count} onChange={(e) => setContainer(c.id, { count: e.target.value })} /></Field>
                    <span className="ct-total">= {formatMt(rowMt)} MT</span>
                    <button type="button" className="icon-btn danger ct-remove" aria-label={`Remove container row ${i + 1}`} onClick={() => removeContainer(c.id)}>✕</button>
                  </div>
                );
              })}
            </div>
            <div className="line-buttons">
              <button type="button" className="btn btn-outline btn-sm" id="add-container-btn" onClick={() => addContainer()}>+ Add container size</button>
              {containerSizes.length > 0 && <span className="ct-sizes">Used before: {containerSizes.map((size) => <button key={size} type="button" className="chip" data-size={size} onClick={() => addContainer(String(size))}>{exactQty(size, 'kg')}</button>)}</span>}
            </div>
            <p className="field-hint">One row for each container size. If the last container is only part filled, give it its own row with the kg in it.</p>
            {oldQty > 0 && <div className="form-warning" id="old-qty">This draft was saved with {formatMt(oldQty)} MT and no containers. Enter the containers before you submit it.</div>}
            <div className="form-grid-3" style={gap}>
              <Field label="Finished qty (MT, auto)"><input type="text" id="b-fin-qty" value={formatMt(finishedQty)} readOnly /></Field>
              <Field label="Start – End time"><input type="text" id="b-time" placeholder="hh:mm – hh:mm" {...bind('time')} /></Field>
              <Field label={setup.qcLabel}><input type="text" id="b-qc-note" value="Sent to QC on submit" readOnly /></Field>
            </div>
            <Field label="Remarks" style={gap}><textarea id="b-remarks" rows={2} maxLength={500} placeholder="Optional shift / process remarks" {...bind('remarks')} /></Field>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline" id="save-draft-btn" data-once disabled={busy} onClick={() => save(false)}>Save draft</button>
            <button type="button" className="btn btn-primary" id="submit-batch-btn" disabled={busy} onClick={(e) => e.currentTarget.form.requestSubmit()}>Submit batch &amp; send to QC</button>
            {draft && <button type="button" className="btn btn-outline" id="cancel-draft-btn" onClick={() => blank(line)}>New Blank</button>}
          </div>
        </form>
      </div>

      <div className="side-stack">
        <div className="card">
          <h3 className="card-title">Live tank levels</h3>
          {tanks.filter((t) => ['bitumen', 'bitumen_other', setup.store, 'diesel', output].includes(t.category)).map((t) => <TankBar key={t.id} tank={t}>{percentOf(t)}%{isLow(t) && ' · LOW'}</TankBar>)}
        </div>

        <div className="card">
          <h3 className="card-title">Batch output and cost (auto)</h3>
          <div className="cost-row"><span>Output</span><strong id="batch-output" style={{ textAlign: 'right' }}>{formatMt(finishedQty)} MT{filled.containers.length > 0 && <div className="page-subtitle containers-line">{containersText(filled.containers)}</div>}</strong></div>
          <div className="cost-row"><span>Bitumen</span><strong id="cost-bitumen">{formatINR(bitumenCost)}</strong></div>
          <div className="cost-row"><span>{setup.costLabel}</span><strong id="cost-additives">{formatINR(additivesCost)}</strong></div>
          {fuels.length > 0 && <div className="cost-row"><span>Diesel</span><strong id="cost-diesel">{formatINR(costSum(fuels))}</strong></div>}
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
                    <td><Badge tone={{ Done: 'success', Draft: 'neutral', 'QC fail': 'danger' }[b.status] || 'warning'}>{b.status === 'Draft' && b.reopened_by ? 'Being corrected' : b.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="page-subtitle" style={{ marginTop: 8 }}>Click a Draft row to resume editing.</p>
        </div>
      </div>
    </div>
  );
}
