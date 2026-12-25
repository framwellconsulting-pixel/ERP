// Goods receipts. A receipt can be made against an open purchase order line, which then counts as received.
import { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MATERIALS, lotNumber } from '../../../shared/plant.js';
import { del, post, url, useAction, useApi } from '../api.js';
import { formatINR, formatNum, mtDecimals, nowStamp, num } from '../format.js';
import { Badge, Field, Loaded, Progress, percentOf, toast } from '../ui.jsx';

const DEFAULT_TARE_KG = 12400;
const HOME = '/purchases/receipts';

const categoryOf = (material) => (material === 'Bitumen' ? 'bitumen' : material === 'Polymer' ? 'polymer' : 'chemical');
const gradesOf = (material) => (material === 'Bitumen' ? ['VG-30', 'VG-10', 'VG-40'] : material === 'Polymer' ? ['SBS Linear', 'Standard'] : ['Standard']);
const tanksOf = (tanks, material) => tanks.filter((t) => t.category === categoryOf(material));
const text = (value) => (value === null || value === undefined ? '' : String(value));
// Small loads need the kilograms: 2 decimals of MT would turn 125 kg into 0.13 MT.
const mt = (n) => n.toFixed(mtDecimals(n));

export default function Receipts() {
  const [params] = useSearchParams();
  const q = useApi(url('/receipts/form', { draftId: params.get('draft') }));
  return <Loaded q={q}>{(data) => <Receipt key={q.version} data={data} poItemId={params.get('po')} />}</Loaded>;
}

// Changing the material resets its tank, rate and grade; the tank stays if it also fits the new material.
function withMaterial(form, material, { rawTanks, purchaseRates }) {
  const tanks = tanksOf(rawTanks, material);
  const tank = tanks.find((t) => String(t.id) === form.tankId) || tanks[0];
  // The last rate paid to a supplier, before freight and tax: those are entered separately.
  return { ...form, material, tankId: text(tank?.id), rate: text(purchaseRates[material] || ''), grade: gradesOf(material)[0] };
}

// The automatic remark goes when the PO line goes; a remark someone typed stays.
const withoutPoRemark = (form) => (/^Against PO-[\d-]+$/.test(form.remarks.trim()) ? { ...form, remarks: '' } : form);

function withPoLine(form, poItemId, data) {
  const item = data.openPoItems.find((it) => String(it.id) === String(poItemId));
  const next = { ...withoutPoRemark(form), poItemId: item ? String(item.id) : '' };
  if (!item) return next;
  const pending = Math.max(0, item.qty - item.received_qty - item.under_qc_qty);
  const pendingMt = item.unit === 'MT' ? pending : pending / 1000;
  const tareKg = next.tareKg === '' ? String(DEFAULT_TARE_KG) : next.tareKg;
  return {
    ...withMaterial(next, item.material, data),
    supplierId: data.suppliers.some((s) => s.id === item.supplier_id) ? String(item.supplier_id) : next.supplierId,
    tareKg,
    challanQty: String(Number(pendingMt.toFixed(3))),
    grossKg: String(Math.round(num(tareKg) + pendingMt * 1000)),
    rate: String(item.rate),
    remarks: `Against ${item.po_no}`
  };
}

function startForm(data, poItemId) {
  const { draft, suppliers, openPoItems } = data;
  const blank = withMaterial({
    supplierId: text(suppliers[0]?.id), challanNo: '', vehicleNo: '', poItemId: '', challanQty: '', grossKg: '', tareKg: '',
    freight: '0', tax: '0', tempC: '', tankId: '2', remarks: ''
  }, draft ? draft.material : 'Bitumen', data);
  if (!draft) return poItemId ? withPoLine(blank, poItemId, data) : blank;
  return {
    ...blank,
    supplierId: text(draft.supplier_id), challanNo: text(draft.challan_no), vehicleNo: text(draft.vehicle_no),
    poItemId: openPoItems.some((it) => it.id === draft.po_item_id) ? String(draft.po_item_id) : '',
    challanQty: text(draft.challan_qty_mt || ''), grossKg: text(draft.gross_kg || ''), tareKg: draft.gross_kg || draft.tare_kg ? text(draft.tare_kg) : '',
    rate: text(draft.rate || ''), freight: text(draft.freight), tax: text(draft.non_claimable_tax),
    grade: text(draft.grade_viscosity), tempC: text(draft.temp_c), tankId: text(draft.tank_id), remarks: text(draft.remarks)
  };
}

function Receipt({ data, poItemId }) {
  const navigate = useNavigate();
  const { suppliers, rawTanks, recentReceipts, drafts, draft, nextGrnNo, openPoItems } = data;
  const [form, setForm] = useState(() => startForm(data, poItemId));
  const [startedAt] = useState(nowStamp);
  const certificate = useRef(null);
  const [busy, run] = useAction({ once: true, onError: (err) => toast(`Receipt was not saved: ${err.message}`, 'error') });
  const [deleting, runDelete] = useAction();
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });

  // The numbers shown are a preview; the server gives out the real ones when the receipt is saved.
  const grnNo = draft ? draft.grn_no : nextGrnNo;
  const isBitumen = form.material === 'Bitumen';
  const unit = isBitumen ? 'MT' : 'kg';
  const challanQty = num(form.challanQty);
  const netMt = Math.max(0, (num(form.grossKg) - num(form.tareKg)) / 1000);
  const diffMt = Math.round((netMt - challanQty) * 1000) / 1000;
  const diffPct = challanQty > 0 ? (diffMt / challanQty) * 100 : 0;
  const units = isBitumen ? netMt : netMt * 1000;
  const landed = units > 0 ? num(form.rate) + (num(form.freight) + num(form.tax)) / units : num(form.rate);
  const warning = netMt > 0 && !(challanQty > 0) ? 'The challan quantity is 0, so the weight cannot be checked against it.'
    : netMt > 0 && Math.abs(diffPct) > 2 ? `Shortage / excess (${diffPct.toFixed(1)}%) exceeds ±2.0% tolerance.` : '';

  const changeMaterial = (material) => {
    const item = openPoItems.find((it) => String(it.id) === form.poItemId);
    let next = form;
    if (item && item.material !== material) {
      next = { ...withoutPoRemark(form), poItemId: '' };
      toast('Material changed, so the receipt is no longer linked to the PO line.');
    }
    setForm(withMaterial(next, material, data));
  };

  const save = (isConfirm) => run(async () => {
    if (isConfirm && netMt <= 0) {
      toast('Net received quantity must be greater than 0.', 'error');
      return false;
    }
    const saved = await post('/receipts', {
      isConfirm, draftId: draft?.id ?? null, material: form.material, supplierId: Number(form.supplierId),
      challanNo: form.challanNo.trim(), vehicleNo: form.vehicleNo.trim(), challanQty, grossKg: num(form.grossKg), tareKg: num(form.tareKg),
      rate: num(form.rate), freight: num(form.freight), tax: num(form.tax), grade: form.grade, tempC: form.tempC === '' ? null : num(form.tempC),
      certName: certificate.current.files[0]?.name || draft?.test_cert_name || '', tankId: Number(form.tankId), remarks: form.remarks.trim(),
      poItemId: form.poItemId ? Number(form.poItemId) : null
    });
    toast(isConfirm ? `Receipt ${saved.grnNo} sent to QC (${saved.qcNo}). Stock is added once QC approves it.`
      : `Receipt ${saved.grnNo} saved as draft. Open it from Draft receipts to finish it.`, 'success');
    navigate(HOME);
  });

  const deleteDraft = () => {
    if (!window.confirm(`Delete draft receipt ${draft.grn_no}? Stock is not affected.`)) return;
    runDelete(async () => {
      await del(`/receipts/drafts/${draft.id}`);
      toast(`Draft ${draft.grn_no} deleted.`, 'success');
      navigate(HOME);
    });
  };

  const gap = { marginTop: 12 };
  return (
    <>
      <p className="page-subtitle tab-intro">A confirmed receipt goes to QC first. The material is unloaded into its tank and added to stock only after QC approves it; if QC rejects it, stock does not change. Every receipt gets a lot number for tracing. Pick an open purchase order to receive against it.</p>

      <div className="stepper">
        <div className="step-pill done">1. Truck arrives · enter challan</div>
        <div className="step-pill done">2. Weigh in / out</div>
        <div className="step-pill active">3. Confirm receipt · QC check</div>
        <div className="step-pill">4. QC approves · unload to tank, stock updated</div>
      </div>

      <div className="workspace-split">
        <div className="card">
          <form id="grn-form" onSubmit={(e) => { e.preventDefault(); save(true); }}>
            <div className="form-section">
              <h3 className="section-title">Receipt details</h3>
              <div className="form-grid-3">
                <Field label="Receipt no. (auto)"><input type="text" value={grnNo} readOnly /></Field>
                <Field label="Lot no. (auto)"><input type="text" value={lotNumber(form.material, grnNo, startedAt)} readOnly /></Field>
                <Field label="Date · time"><input type="text" value={startedAt} readOnly /></Field>
              </div>
              <div className="form-grid-3" style={gap}>
                <Field label="Material">
                  <select id="g-mat" required value={form.material} onChange={(e) => changeMaterial(e.target.value)}>{MATERIALS.filter((m) => m.purchasable).map((m) => <option key={m.name}>{m.name}</option>)}</select>
                </Field>
                <Field label="Supplier">
                  <select id="g-sup" required {...bind('supplierId')}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                </Field>
                <Field label="Challan / invoice no."><input type="text" id="g-challan" placeholder="Type or scan" required {...bind('challanNo')} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="Vehicle no."><input type="text" id="g-vehicle" placeholder="XX-00-XX-0000" required {...bind('vehicleNo')} /></Field>
                <Field label="Against purchase order">
                  <select id="g-po" value={form.poItemId} onChange={(e) => setForm(withPoLine(form, e.target.value, data))}>
                    <option value="">No PO (spot purchase)</option>
                    {openPoItems.map((it) => <option key={it.id} value={it.id}>{poLineText(it)}</option>)}
                  </select>
                </Field>
              </div>
            </div>

            <div className="form-section">
              <h3 className="section-title">Quantity</h3>
              <div className="form-grid-3">
                <Field label="Qty as per challan (MT)"><input type="number" id="g-challan-qty" step="0.001" min="0" placeholder="0.00" required {...bind('challanQty')} /></Field>
                <Field label="Gross weight (kg)"><input type="number" id="g-gross" step="1" min="0" placeholder="0" required {...bind('grossKg')} /></Field>
                <Field label="Tare weight (kg)"><input type="number" id="g-tare" step="1" min="0" placeholder="0" required {...bind('tareKg')} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="Net received (MT, auto)"><input type="text" id="g-net-mt" value={mt(netMt)} readOnly /></Field>
                <Field label="Variance vs challan">
                  <input type="text" readOnly value={challanQty > 0 ? `${diffMt >= 0 ? '+' : ''}${mt(diffMt)} MT (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%)` : 'Enter the challan quantity'} />
                </Field>
              </div>
              {warning && <div className="form-warning">{warning}</div>}
            </div>

            <div className="form-section">
              <h3 className="section-title">Cost</h3>
              <div className="form-grid-3">
                <Field label={`Rate (₹ per ${unit})`}><input type="number" id="g-rate" step="0.01" min="0" required {...bind('rate')} /></Field>
                <Field label="Freight &amp; other charges (₹)"><input type="number" id="g-freight" step="1" min="0" {...bind('freight')} /></Field>
                <Field label="Non-claimable tax (₹)"><input type="number" id="g-tax" step="1" min="0" {...bind('tax')} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="Landed cost per unit (auto)"><input type="text" id="g-landed" value={`${formatINR(landed)} / ${unit}`} readOnly /></Field>
              </div>
            </div>

            <div className="form-section">
              <h3 className="section-title">Quality &amp; storage</h3>
              <div className="form-grid-3">
                <Field label="Grade / viscosity"><select id="g-grade" {...bind('grade')}>{gradesOf(form.material).map((g) => <option key={g}>{g}</option>)}</select></Field>
                <Field label="Temperature (°C)"><input type="number" id="g-temp" step="1" placeholder="Optional" {...bind('tempC')} /></Field>
                <Field label="Test certificate"><input type="file" id="g-cert" ref={certificate} style={{ padding: 5 }} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="QC status"><input type="text" value="Sent to QC on confirm" readOnly /></Field>
                <Field label="Storage tank (unload after QC approval)">
                  <select id="g-tank" required {...bind('tankId')}>{tanksOf(rawTanks, form.material).map((t) => <option key={t.id} value={t.id}>{t.name} ({Math.round((t.current_mt / t.capacity_mt) * 100)}%)</option>)}</select>
                </Field>
              </div>
              <Field label="Remarks" style={gap}><input type="text" id="g-remarks" placeholder="Optional inspection or tanker notes" {...bind('remarks')} /></Field>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-outline" id="g-draft-btn" data-once disabled={busy} onClick={() => save(false)}>Save draft</button>
              <button type="submit" className="btn btn-primary" id="g-confirm-btn" disabled={busy}>Confirm receipt &amp; send to QC</button>
              {draft && (
                <>
                  <button type="button" className="btn btn-ghost" onClick={() => navigate(HOME)}>New blank</button>
                  <button type="button" className="btn btn-ghost" id="g-delete-btn" disabled={busy || deleting} onClick={deleteDraft}>Delete draft</button>
                </>
              )}
            </div>
          </form>
        </div>

        <div className="side-stack">
          <div className="card">
            <h3 className="card-title">Stock preview (after QC approval)</h3>
            <StockPreview tank={rawTanks.find((t) => String(t.id) === form.tankId)} netMt={netMt} />
          </div>

          <div className="card">
            <h3 className="card-title">What happens on confirm</h3>
            <p className="page-subtitle" style={{ lineHeight: 1.6 }}>
              Lot created and tagged <strong>Under QC</strong> · request sent to the QC dashboard · stock, tank level and the PO line stay unchanged.
              When QC approves with remarks and a QC report, raw stock and the tank level go up, the lot becomes usable for batches, and the PO line is received. If QC rejects, the material is not unloaded and stock is not added.
            </p>
          </div>

          {drafts.length > 0 && (
            <div className="card">
              <h3 className="card-title">Draft receipts</h3>
              {drafts.map((d) => (
                <div key={d.id} className="cost-row">
                  <span><strong>…{d.grn_no.slice(-3)}</strong> · {d.material} · {formatNum(d.net_mt, 2)} MT</span>
                  {d.id === draft?.id ? <span className="page-subtitle">open</span> : <button type="button" className="btn btn-outline btn-sm" data-open-draft={d.id} onClick={() => navigate(`${HOME}?draft=${d.id}`)}>Open</button>}
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <h3 className="card-title">Recent receipts</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>GRN</th><th>Material</th><th>Qty</th><th>QC</th></tr></thead>
                <tbody>
                  {recentReceipts.map((r) => (
                    <tr key={r.id}>
                      <td><strong>…{r.grn_no.slice(-3)}</strong></td>
                      <td>{r.material}</td>
                      <td>{r.net_mt < 1 ? `${formatNum(r.net_mt * 1000, 0)} kg` : `${formatNum(r.net_mt, 1)} MT`}</td>
                      <td><Badge tone={{ Accepted: 'success', Hold: 'warning', 'Under QC': 'warning' }[r.qc_result] || 'danger'}>{r.qc_result === 'Accepted' ? 'OK' : r.qc_result}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function poLineText(it) {
  const dec = it.unit === 'MT' ? 2 : 0;
  const pending = Math.max(0, it.qty - it.received_qty - it.under_qc_qty);
  return `${it.po_no} · ${it.material} · ${formatNum(pending, dec)} ${it.unit} pending${it.under_qc_qty > 0 ? ` (+${formatNum(it.under_qc_qty, dec)} under QC)` : ''}`;
}

function StockPreview({ tank, netMt }) {
  if (!tank) return null;
  const now = percentOf(tank);
  const after = percentOf({ ...tank, current_mt: tank.current_mt + netMt });
  const held = tank.under_qc_mt || 0; // already promised to receipts waiting for QC
  const free = Math.max(0, tank.capacity_mt - tank.current_mt - held);
  const low = now <= tank.reorder_pct ? 'low' : '';
  return (
    <div id="stock-preview-box">
      <div className="tank-item">
        <div className="tank-row"><span>{tank.name} – now</span><span className={low && 'low-flag'}>{now}%</span></div>
        <Progress pct={now} className={low} />
      </div>
      <div className="tank-item" style={{ marginTop: 12 }}>
        <div className="tank-row"><span>After QC approves this receipt</span><strong>{after}%</strong></div>
        <Progress pct={after} className="preview" />
      </div>
      <p className="page-subtitle" style={{ marginTop: 10 }}>
        Tank capacity: {tank.capacity_mt} MT · Free space: {free.toFixed(1)} MT{held > 0 && ` (${held.toFixed(1)} MT held for items under QC)`}.
      </p>
      {netMt > free + 1e-9 && <div className="form-warning">Load ({netMt.toFixed(1)} MT) exceeds free space ({free.toFixed(1)} MT)!</div>}
    </div>
  );
}
