// Goods receipts. A receipt can be made against an open purchase order line, which then counts as received.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { BITUMEN, MATERIALS, isInLitres, loadText, lotNumber, materialInfo, ownQty, tankText } from '../../../shared/plant.js';
import { del, post, url, useAction, useApi } from '../api.js';
import { exactQty, formatINR, formatMoney, formatNum, mtDecimals, nowStamp, num } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { isManager, seesPurchasePrices, useSession } from '../session.js';
import { isLow } from './plantParts.jsx';
import { Badge, Field, FormModal, Loaded, Progress, percentOf, toast, useForm } from '../ui.jsx';
import { CorrectionNote, LockedEntry } from './corrections.jsx';

const DEFAULT_TARE_KG = 12400;
const HOME = '/purchases/receipts';

const text = (value) => (value === null || value === undefined ? '' : String(value));
// Small loads need the kilograms: 2 decimals of MT would turn 125 kg into 0.13 MT.
const mt = (n) => n.toFixed(mtDecimals(n));

export default function Receipts() {
  const [params] = useSearchParams();
  const q = useApi(url('/receipts/form', { draftId: params.get('draft') }));
  const { user } = useSession();
  const navigate = useNavigate();
  return (
    <Loaded q={q}>
      {(data) => (data.draft?.reopened_by && !isManager(user)
        ? <LockedEntry draft={data.draft} onNew={() => navigate(HOME)} />
        : <Receipt key={q.version} data={data} poItemId={params.get('po')} />)}
    </Loaded>
  );
}

// Changing the material resets its rate.
function withMaterial(form, material, { purchaseRates }) {
  // The gate gets no rates from the server and enters none. The last rate paid to a supplier, before freight and tax: those are entered separately.
  return { ...form, material, rate: text(purchaseRates?.[material] || '') };
}

// The automatic remark goes when the PO line goes; a remark someone typed stays.
const withoutPoRemark = (form) => (/^Against PO-[\d-]+$/.test(form.remarks.trim()) ? { ...form, remarks: '' } : form);

// Fills in what is still to come on a PO line, in the fields its material uses.
function expected(form, item, pending) {
  if (isInLitres(item.material)) return { litres: String(Number(pending.toFixed(3))), challanLitres: String(Number(pending.toFixed(3))) };
  const pendingMt = item.unit === 'MT' ? pending : pending / 1000;
  const tareKg = form.tareKg === '' ? String(DEFAULT_TARE_KG) : form.tareKg;
  return { tareKg, challanQty: String(Number(pendingMt.toFixed(3))), grossKg: String(Math.round(num(tareKg) + pendingMt * 1000)) };
}

function withPoLine(form, poItemId, data) {
  const item = data.openPoItems.find((it) => String(it.id) === String(poItemId));
  const next = { ...withoutPoRemark(form), poItemId: item ? String(item.id) : '' };
  if (!item) return next;
  const pending = Math.max(0, item.qty - item.received_qty - item.under_qc_qty);
  return {
    ...withMaterial(next, item.material, data),
    ...expected(next, item, pending),
    supplierId: data.suppliers.some((s) => s.id === item.supplier_id) ? String(item.supplier_id) : next.supplierId,
    rate: text(item.rate),
    remarks: `Against ${item.po_no}`
  };
}

function startForm(data, poItemId) {
  const { draft, suppliers, openPoItems } = data;
  const blank = withMaterial({
    supplierId: text(suppliers[0]?.id), challanNo: '', vehicleNo: '', poItemId: '', challanQty: '', grossKg: '', tareKg: '', challanLitres: '', litres: '',
    freight: '0', tax: '0', remarks: ''
  }, draft ? draft.material : BITUMEN, data);
  if (!draft) return poItemId ? withPoLine(blank, poItemId, data) : blank;
  return {
    ...blank,
    supplierId: text(draft.supplier_id), challanNo: text(draft.challan_no), vehicleNo: text(draft.vehicle_no),
    poItemId: openPoItems.some((it) => it.id === draft.po_item_id) ? String(draft.po_item_id) : '',
    ...(isInLitres(draft.material)
      ? { challanLitres: text(ownQty(draft.material, draft.challan_qty_mt) || ''), litres: text(ownQty(draft.material, draft.net_mt) || '') }
      : { challanQty: text(draft.challan_qty_mt || '') }),
    grossKg: text(draft.gross_kg || ''), tareKg: draft.gross_kg || draft.tare_kg ? text(draft.tare_kg) : '',
    rate: text(draft.rate || ''), freight: text(draft.freight), tax: text(draft.non_claimable_tax),
    remarks: text(draft.remarks)
  };
}

function Receipt({ data, poItemId }) {
  const { user } = useSession();
  const costs = seesPurchasePrices(user);
  const navigate = useNavigate();
  const { suppliers, receivingTanks, recentReceipts, drafts, draft, nextGrnNo, openPoItems } = data;
  const [form, setForm] = useState(() => startForm(data, poItemId));
  const [startedAt] = useState(() => (draft?.reopened_by ? draft.created_at : nowStamp()));
  const kept = useKept(`receipt ${draft?.id ?? 'new'}`, form, setForm);
  const [busy, run] = useAction({ once: true, onError: (err) => toast(`Receipt was not saved: ${err.message}`, 'error') });
  const [deleting, runDelete] = useAction();
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });

  // The numbers shown are a preview; the server gives out the real ones when the receipt is saved.
  const grnNo = draft ? draft.grn_no : nextGrnNo;
  const { unit } = materialInfo(form.material);
  // Diesel is entered in litres, everything else is weighed. Like the server, netMt then holds thousands of litres.
  const inLitres = isInLitres(form.material);
  const challanQty = inLitres ? num(form.challanLitres) / 1000 : num(form.challanQty);
  const netMt = inLitres ? num(form.litres) / 1000 : Math.max(0, (num(form.grossKg) - num(form.tareKg)) / 1000);
  const diffMt = inLitres ? netMt - challanQty : Math.round((netMt - challanQty) * 1000) / 1000;
  const diffText = inLitres ? exactQty(ownQty(form.material, diffMt), 'L') : `${mt(diffMt)} MT`;
  const diffPct = challanQty > 0 ? (diffMt / challanQty) * 100 : 0;
  const units = ownQty(form.material, netMt);
  const landed = units > 0 ? num(form.rate) + (num(form.freight) + num(form.tax)) / units : num(form.rate);
  const warning = netMt > 0 && !(challanQty > 0) ? 'The challan quantity is 0, so the quantity received cannot be checked against it.'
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
      toast(inLitres ? 'Enter the litres received.' : 'Net received quantity must be greater than 0.', 'error');
      return false;
    }
    const saved = await post('/receipts', {
      isConfirm, draftId: draft?.id ?? null, material: form.material, supplierId: Number(form.supplierId),
      challanNo: form.challanNo.trim(), vehicleNo: form.vehicleNo.trim(),
      ...(inLitres ? { litres: num(form.litres), challanLitres: num(form.challanLitres) } : { challanQty, grossKg: num(form.grossKg), tareKg: num(form.tareKg) }),
      ...(costs && { rate: num(form.rate), freight: num(form.freight), tax: num(form.tax) }),
      remarks: form.remarks.trim(),
      poItemId: form.poItemId ? Number(form.poItemId) : null
    });
    kept.clear();
    toast(isConfirm ? `Receipt ${saved.grnNo} sent to QC (${saved.qcNo}). Stock is added once QC approves it.`
      : `Receipt ${saved.grnNo} saved as draft. Open it from Draft receipts to finish it.`, 'success');
    navigate(HOME);
  });

  const deleteDraft = () => {
    if (!window.confirm(`Delete draft receipt ${draft.grn_no}? Stock is not affected.`)) return;
    runDelete(async () => {
      await del(`/receipts/drafts/${draft.id}`);
      kept.clear();
      toast(`Draft ${draft.grn_no} deleted.`, 'success');
      navigate(HOME);
    });
  };

  const gap = { marginTop: 12 };
  return (
    <>
      <p className="page-subtitle tab-intro">A confirmed receipt goes to QC first. The material is added to stock only after QC approves it; if QC rejects it, stock does not change. Every receipt gets a lot number for tracing. Pick an open purchase order to receive against it.</p>

      <div className="stepper">
        <div className="step-pill done">1. Truck arrives · enter challan</div>
        <div className="step-pill done">2. {inLitres ? 'Measure the litres' : 'Weigh in / out'}</div>
        <div className="step-pill active">3. Confirm receipt · QC check</div>
        <div className="step-pill">4. QC approves · stock updated</div>
      </div>

      <div className="workspace-split">
        <div className="card">
          <KeptEntry kept={kept} />
          {draft?.reopened_by && <CorrectionNote draft={draft} />}
          {/* No submit button in here: with one, Enter in any field would send the receipt to QC. */}
          <form id="grn-form" onSubmit={(e) => { e.preventDefault(); save(true); }}>
            <div className="form-section">
              <h3 className="section-title">Receipt details</h3>
              <div className="form-grid-3">
                <Field label="Receipt no. (auto)"><input type="text" value={grnNo} readOnly /></Field>
                <Field label="Lot no. (auto)"><input type="text" value={draft?.reopened_by && draft.material === form.material ? draft.lot_no : lotNumber(form.material, grnNo, startedAt)} readOnly /></Field>
                <Field label="Date · time"><input type="text" value={startedAt} readOnly /></Field>
              </div>
              <div className="form-grid-3" style={gap}>
                <Field label="Material">
                  <select id="g-mat" required value={form.material} onChange={(e) => changeMaterial(e.target.value)}>{MATERIALS.filter((m) => m.purchasable).map((m) => <option key={m.name}>{m.name}</option>)}</select>
                </Field>
                <Field label="Supplier">
                  <select id="g-sup" required {...bind('supplierId')}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                </Field>
                <Field label="Challan / invoice no."><input type="text" id="g-challan" maxLength={40} placeholder="Type or scan" required {...bind('challanNo')} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="Vehicle no."><input type="text" id="g-vehicle" maxLength={30} placeholder="XX-00-XX-0000" required {...bind('vehicleNo')} /></Field>
                <Field label="Against purchase order">
                  <select id="g-po" value={form.poItemId} onChange={(e) => setForm(withPoLine(form, e.target.value, data))}>
                    <option value="">No PO (spot purchase)</option>
                    {openPoItems.map((it) => <option key={it.id} value={it.id}>{poLineText(it)}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Remarks" style={gap}><input type="text" id="g-remarks" maxLength={500} placeholder="Optional" {...bind('remarks')} /></Field>
            </div>

            <div className="form-section">
              <h3 className="section-title">Quantity</h3>
              {!inLitres && <div className="form-grid-3">
                <Field label="Qty as per challan (MT)"><input type="number" id="g-challan-qty" step="0.001" min="0" placeholder="0.00" required {...bind('challanQty')} /></Field>
                <Field label="Gross weight (kg)"><input type="number" id="g-gross" step="1" min="0" placeholder="0" required {...bind('grossKg')} /></Field>
                <Field label="Tare weight (kg)"><input type="number" id="g-tare" step="1" min="0" placeholder="0" required {...bind('tareKg')} /></Field>
              </div>}
              {inLitres && <div className="form-grid-2">
                <Field label="Litres as per challan"><input type="number" id="g-challan-litres" step="any" min="0" placeholder="0" required {...bind('challanLitres')} /></Field>
                <Field label="Litres received"><input type="number" id="g-litres" step="any" min="0" placeholder="0" required {...bind('litres')} /></Field>
              </div>}
              <div className="form-grid-2" style={gap}>
                {!inLitres && <Field label="Net received (MT, auto)"><input type="text" id="g-net-mt" value={mt(netMt)} readOnly /></Field>}
                <Field label="Variance vs challan">
                  <input type="text" readOnly value={challanQty > 0 ? `${diffMt >= 0 ? '+' : ''}${diffText} (${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%)` : 'Enter the challan quantity'} />
                </Field>
              </div>
              {warning && <div className="form-warning">{warning}</div>}
            </div>

            {costs && <div className="form-section">
              <h3 className="section-title">Cost</h3>
              <div className="form-grid-3">
                <Field label={`Rate (₹ per ${unit})`}><input type="number" id="g-rate" step="0.01" min="0" required {...bind('rate')} /></Field>
                <Field label="Freight &amp; other charges (₹)"><input type="number" id="g-freight" step="1" min="0" {...bind('freight')} /></Field>
                <Field label="Non-claimable tax (₹)"><input type="number" id="g-tax" step="1" min="0" {...bind('tax')} /></Field>
              </div>
              <div className="form-grid-2" style={gap}>
                <Field label="Landed cost per unit (auto)"><input type="text" id="g-landed" value={`${formatINR(landed)} / ${unit}`} readOnly /></Field>
              </div>
            </div>}

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-outline" id="g-draft-btn" data-once disabled={busy} onClick={() => save(false)}>Save draft</button>
              <button type="button" className="btn btn-primary" id="g-confirm-btn" disabled={busy} onClick={(e) => e.currentTarget.form.requestSubmit()}>Confirm receipt &amp; send to QC</button>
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
            <StockPreview tank={receivingTanks[form.material]} netMt={netMt} />
          </div>

          <div className="card">
            <h3 className="card-title">What happens on confirm</h3>
            <p className="page-subtitle" style={{ lineHeight: 1.6 }}>
              Lot created and tagged <strong>Under QC</strong> · request sent to the QC dashboard · stock, tank level and the PO line stay unchanged.
              When QC approves with remarks and a QC report, raw stock and the tank level go up, the lot becomes usable for batches, and the PO line is received. If QC rejects, stock is not added.
            </p>
          </div>

          {drafts.length > 0 && (
            <div className="card">
              <h3 className="card-title">Draft receipts</h3>
              {drafts.map((d) => (
                <div key={d.id} className="cost-row">
                  <span><strong>…{d.grn_no.slice(-3)}</strong> · {d.material} · {loadText(d.material, d.net_mt)}{d.reopened_by && isManager(user) && ' · being corrected'}</span>
                  {d.id === draft?.id ? <span className="page-subtitle">open</span> : d.reopened_by && !isManager(user) ? <span className="page-subtitle">being corrected by {d.reopened_by}</span> : <button type="button" className="btn btn-outline btn-sm" data-open-draft={d.id} onClick={() => navigate(`${HOME}?draft=${d.id}`)}>Open</button>}
                </div>
              ))}
            </div>
          )}

          {data.costReceipts?.length > 0 && <ReceiptCosts receipts={data.costReceipts} />}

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
                      <td>{r.net_mt < 1 && !isInLitres(r.material) ? `${formatNum(r.net_mt * 1000, 0)} kg` : loadText(r.material, r.net_mt, 1)}</td>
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

// The gate enters no costs, so the server fills in the last known rate. The real cost is entered here.
// Saving does not load the page again, so a receipt being typed next to it stays.
function ReceiptCosts({ receipts }) {
  const [list, setList] = useState(receipts);
  const [editing, setEditing] = useState(null);
  return (
    <div className="card" id="receipt-costs">
      <h3 className="card-title">Correct a cost</h3>
      <p className="page-subtitle">Confirmed receipts whose lot is not used yet.</p>
      {list.map((g) => (
        <div key={g.id} className="cost-row">
          <span><strong>…{g.grn_no.slice(-3)}</strong> · {g.material} · {loadText(g.material, g.net_mt, mtDecimals(g.net_mt))} · {formatMoney(g.rate)}</span>
          <button type="button" className="btn btn-outline btn-sm" data-edit-cost={g.id} onClick={() => setEditing(g)}>Edit</button>
        </div>
      ))}
      {editing && <CostModal grn={editing} onClose={() => setEditing(null)} onSaved={(costs) => setList(list.map((g) => (g.id === editing.id ? { ...g, ...costs } : g)))} />}
    </div>
  );
}

function CostModal({ grn, onClose, onSaved }) {
  const { form, bind } = useForm({ rate: text(grn.rate), freight: text(grn.freight), tax: text(grn.non_claimable_tax) });
  const save = async () => {
    const costs = { rate: num(form.rate), freight: num(form.freight), tax: num(form.tax) };
    await post(`/receipts/${grn.id}/costs`, costs);
    toast(`Cost of ${grn.grn_no} saved.`, 'success');
    onSaved({ rate: costs.rate, freight: costs.freight, non_claimable_tax: costs.tax });
    onClose();
  };
  return (
    <FormModal id="cost-form" title={`Cost · ${grn.grn_no}`} submit="Save cost" onSave={save} onClose={onClose}>
      <p className="page-subtitle">{grn.material} · {grn.supplier_name || '—'} · challan {grn.challan_no || '—'}</p>
      <div className="form-grid-3" style={{ marginTop: 12 }}>
        <Field label={`Rate (₹ per ${materialInfo(grn.material).unit})`}><input type="number" id="c-rate" step="0.01" min="0" required {...bind('rate')} /></Field>
        <Field label="Freight &amp; other charges (₹)"><input type="number" id="c-freight" step="0.01" min="0" {...bind('freight')} /></Field>
        <Field label="Non-claimable tax (₹)"><input type="number" id="c-tax" step="0.01" min="0" {...bind('tax')} /></Field>
      </div>
    </FormModal>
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
  const held = tank.reserved; // already promised to items waiting for QC
  const free = Math.max(0, tank.free);
  const low = isLow(tank) ? 'low' : '';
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
        Tank capacity: {tankText(tank, tank.capacity_mt, Number.isInteger(tank.capacity_mt) ? 0 : 1)} · Free space: {tankText(tank, free)}{held > 0 && ` (${tankText(tank, held)} held for items under QC)`}.
      </p>
      {netMt > free + 1e-9 && <div className="form-warning">Load ({tankText(tank, netMt)}) exceeds free space ({tankText(tank, free)})!</div>}
    </div>
  );
}
