// Bills of materials, and the planner that turns planned output into purchase orders.
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { MATERIALS, addDays, materialInfo } from '../../../shared/plant.js';
import { del, post, useAction, useApi } from '../api.js';
import { formatINR, formatNum, exactQty, formatQty, num, today } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { useSession } from '../session.js';
import { Badge, ConfirmModal, EmptyRow, Field, Loaded, toast } from '../ui.jsx';
import { PickList, cleanName } from './setupWindows.jsx';

const HOME = '/purchases/bom';

export default function Boms() {
  const q = useApi('/boms');
  return <Loaded q={q}>{(data) => <BomList data={data} reload={q.reload} />}</Loaded>;
}

function BomList({ data: { boms, suppliers }, reload }) {
  const navigate = useNavigate();
  const [archiving, setArchiving] = useState(null);
  const [busy, run] = useAction();
  const archive = () => run(async () => {
    await del(`/boms/${archiving.id}`);
    toast(`${archiving.bom_no} archived.`, 'success');
    setArchiving(null);
    reload();
  });
  return (
    <>
      <div className="card">
        <div className="list-toolbar">
          <h3 className="card-title" style={{ margin: 0 }}>Bills of materials</h3>
          <button type="button" className="btn btn-primary btn-sm" id="bom-new-btn" onClick={() => navigate(`${HOME}/new`)}>+ New BOM</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>BOM no.</th><th>Name</th><th>Item to produce</th><th className="num">Output qty</th><th>Components</th><th className="num">Est. material cost / MT</th><th /></tr></thead>
            <tbody>
              {boms.map((b) => (
                <tr key={b.id}>
                  <td><strong>{b.bom_no}</strong></td>
                  <td>{b.name}{b.description && <div className="page-subtitle">{b.description}</div>}</td>
                  <td>{b.product_name || '—'}<div className="page-subtitle">{b.line}</div></td>
                  <td className="num">{formatNum(b.output_qty, 2)} MT</td>
                  <td>{b.components.map((c) => <span key={c.id} className="comp-chip">{c.material} {exactQty(c.qty, c.unit)}{c.scrap_pct > 0 && ` · ${formatNum(c.scrap_pct, 1)}% scrap`}</span>)}</td>
                  <td className="num"><strong>{formatINR(b.costPerMt)}</strong>{b.missingRates.length > 0 && <div className="page-subtitle">without {b.missingRates.join(', ')}: no rate yet</div>}</td>
                  <td className="row-actions">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate(`${HOME}/${b.id}`)}>Edit</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setArchiving(b)}>Archive</button>
                  </td>
                </tr>
              ))}
              {!boms.length && <EmptyRow span={7}>No bills of materials yet. Create one to start planning raw material purchases.</EmptyRow>}
            </tbody>
          </table>
        </div>
      </div>

      <Planner boms={boms} suppliers={suppliers} />

      {archiving && (
        <ConfirmModal
          title={`Archive ${archiving.bom_no}?`}
          text={`${archiving.name} will be removed from the BOM list and the purchase planner. Existing purchase orders are not affected.`}
          no="Keep BOM" yes="Archive BOM" busy={busy} onNo={() => setArchiving(null)} onYes={archive}
        />
      )}
    </>
  );
}

// ---------- Purchase planner ----------

function defaultPlan(boms) {
  const lines = [['RS', 80], ['PMB 70', 100]].map(([grade, qty]) => ({ bomId: boms.find((b) => b.grade === grade)?.id, qty })).filter((l) => l.bomId);
  return lines.length ? lines : boms.slice(0, 1).map((b) => ({ bomId: b.id, qty: 50 }));
}

const orderQty = (r) => (r.shortfall <= 0 ? 0 : r.unit === 'MT' ? Math.ceil(r.shortfall * 2) / 2 : Math.ceil(r.shortfall / 10) * 10);

function Planner({ boms, suppliers }) {
  const navigate = useNavigate();
  const { memory } = useSession();
  // The plan is kept while the user looks at other pages.
  const [saved, setSaved] = useState(() => memory.plan || defaultPlan(boms));
  const lines = saved.filter((l) => boms.some((b) => b.id === l.bomId));
  const setLines = (next) => { memory.plan = next; setSaved(next); };
  // Rate and supplier typed per material are kept while the plan is being changed.
  const [typed, setTypedState] = useState(() => memory.planTyped || {});
  const setTyped = (next) => { memory.planTyped = next; setTypedState(next); };

  const asked = JSON.stringify(lines.map((l) => ({ bomId: l.bomId, qty: num(l.qty) })));
  const [plan, setPlan] = useState({ asked: null, rows: [] });
  useEffect(() => {
    let current = true;
    post('/boms/plan', { lines: JSON.parse(asked) }).then((requirements) => {
      if (!current) return;
      setPlan({ asked, rows: requirements.map((r) => ({ ...r, picked: r.shortfall > 0, qty: String(orderQty(r)) })) });
    }, (err) => { if (current) toast(err.message, 'error'); });
    return () => { current = false; };
  }, [asked]);

  const [neededBy, setNeededBy] = useState(addDays(today(), 5));
  const [busy, run] = useAction({ once: true });
  const setRow = (material, change) => setPlan((p) => ({ ...p, rows: p.rows.map((r) => (r.material === material ? { ...r, ...change } : r)) }));
  const setTypedFor = (material, change) => setTyped({ ...typed, [material]: { ...typed[material], ...change } });
  const rateOf = (r) => typed[r.material]?.rate ?? String(r.rate);
  const supplierOf = (r) => [typed[r.material]?.supplierId, r.supplierId].find((id) => suppliers.some((s) => s.id === Number(id))) ?? '';
  const costOf = (r) => num(r.qty) * num(rateOf(r));
  const picked = plan.rows.filter((r) => r.purchasable && r.picked && num(r.qty) > 0);

  const create = () => run(async () => {
    const created = await post('/purchase-orders', {
      lines: picked.map((r) => ({ material: r.material, qty: num(r.qty), rate: num(rateOf(r)), supplierId: Number(supplierOf(r)) })),
      meta: {
        expectedDate: neededBy, source: 'BOM plan',
        notes: `BOM plan: ${lines.map((l) => `${formatNum(l.qty, 1)} MT ${boms.find((b) => b.id === l.bomId).grade}`).join(' + ')}`
      }
    });
    memory.planTyped = {};
    toast(`Created ${created.map((c) => c.poNo).join(', ')}.`, 'success');
    navigate('/purchases/orders');
  });

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3 className="card-title">
        Raw material purchase planning
        <span className="page-subtitle" style={{ fontWeight: 400 }}>Required = BOM qty × planned output ÷ BOM output × (1 + scrap %)</span>
      </h3>
      <div className="plan-lines">
        {lines.map((line, i) => (
          <div key={i} className="plan-line">
            <select aria-label="Bill of materials" value={line.bomId} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, bomId: Number(e.target.value) } : l)))}>
              {boms.map((b) => <option key={b.id} value={b.id}>{b.bom_no} · {b.name}</option>)}
            </select>
            <div className="input-suffix">
              <input type="number" className="plan-qty" min="0" step="0.5" aria-label="Planned output" value={line.qty} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, qty: e.target.value } : l)))} />
              <span>MT planned</span>
            </div>
            <button type="button" className="icon-btn danger" aria-label="Remove from plan" onClick={() => setLines(lines.filter((l) => l !== line))}>✕</button>
          </div>
        ))}
        {!lines.length && <p className="page-subtitle">Add a product to see what raw material it needs.</p>}
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <button
          type="button" className="btn btn-link" disabled={!boms.length}
          onClick={() => { const next = boms.find((b) => !lines.some((l) => l.bomId === b.id)) || boms[0]; setLines([...lines, { bomId: next.id, qty: next.output_qty }]); }}
        >+ Add product to plan</button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th /><th>Material</th><th className="num">Required</th><th className="num">In stock</th><th className="num">On order</th><th className="num">Shortfall</th><th className="num">Order qty</th><th className="num">Rate (₹)</th><th>Supplier</th><th className="num">Est. cost</th></tr>
          </thead>
          <tbody id="plan-req">
            {plan.rows.map((r) => {
              const dec = r.unit === 'MT' ? 2 : 0;
              if (!r.purchasable) {
                return <tr key={r.material} className="muted-row"><td /><td>{r.material}</td><td className="num">{formatQty(r.required, r.unit)}</td><td colSpan={7} className="page-subtitle">Plant utility, not purchased</td></tr>;
              }
              return (
                <tr key={r.material} data-req={r.material}>
                  <td><input type="checkbox" checked={r.picked} aria-label={`Order ${r.material}`} onChange={(e) => setRow(r.material, { picked: e.target.checked })} /></td>
                  <td><strong>{r.material}</strong></td>
                  <td className="num">{formatQty(r.required, r.unit)}</td>
                  <td className="num">{formatNum(r.available, dec)}</td>
                  <td className="num">{formatNum(r.onOrder, dec)}{r.underQc > 0 && <div className="page-subtitle">+{formatNum(r.underQc, dec)} under QC</div>}</td>
                  <td className="num">{r.shortfall > 0 ? <Badge tone="danger">{formatQty(r.shortfall, r.unit)}</Badge> : <Badge tone="success">Covered</Badge>}</td>
                  <td className="num"><input type="number" className="req-qty compact" min="0" step={r.unit === 'MT' ? '0.5' : '10'} aria-label={`Order quantity of ${r.material}`} value={r.qty} onChange={(e) => setRow(r.material, { qty: e.target.value })} /></td>
                  <td className="num"><input type="number" className="req-rate compact" min="0" step="0.01" aria-label={`Rate of ${r.material}`} value={rateOf(r)} onChange={(e) => setTypedFor(r.material, { rate: e.target.value })} /></td>
                  <td>
                    <select className="req-sup compact" aria-label={`Supplier of ${r.material}`} value={supplierOf(r)} onChange={(e) => setTypedFor(r.material, { supplierId: e.target.value })}>
                      <option value="">Select</option>
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </td>
                  <td className="num req-cost">{formatINR(costOf(r))}</td>
                </tr>
              );
            })}
            {!plan.rows.length && plan.asked !== null && <EmptyRow span={10}>Nothing planned yet.</EmptyRow>}
          </tbody>
        </table>
      </div>
      <div className="plan-footer">
        <Field label="Needed by" style={{ maxWidth: 200 }}><input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} /></Field>
        <div className="plan-total">
          <span className="kpi-label">Selected order value</span>
          <strong>{formatINR(picked.reduce((s, r) => s + costOf(r), 0))}</strong>
        </div>
        <button type="button" className="btn btn-primary" id="plan-create" disabled={busy || !picked.length || plan.asked !== asked} onClick={create}>
          {picked.length ? `Create purchase orders (${picked.length} material${picked.length > 1 ? 's' : ''})` : 'Nothing selected to order'}
        </button>
      </div>
    </div>
  );
}

// ---------- New / edit ----------

export function BomEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const q = useApi('/boms');
  return (
    <Loaded q={q}>
      {(data) => {
        const existing = id === 'new' ? null : data.boms.find((b) => b.id === Number(id));
        if (id !== 'new' && !existing) {
          return <div className="card"><p>That bill of materials no longer exists.</p><button type="button" className="btn btn-outline" onClick={() => navigate(HOME)}>Back to the list</button></div>;
        }
        return <BomForm key={id} data={data} refresh={q.refresh} existing={existing} />;
      }}
    </Loaded>
  );
}

const BLANK = { material: '', qty: '1', scrapPct: '0' };

function BomForm({ data: { products, rates, nextBomNo }, refresh, existing }) {
  const navigate = useNavigate();
  const [bomNo] = useState(existing ? existing.bom_no : nextBomNo);
  const [form, setForm] = useState({
    name: existing?.name || '', productId: String(existing?.product_id || ''), outputQty: String(existing?.output_qty ?? 10), description: existing?.description || ''
  });
  const [components, setComponents] = useState(existing
    ? existing.components.map((c) => ({ material: c.material, qty: String(c.qty), scrapPct: String(c.scrap_pct) }))
    : [BLANK]);
  const kept = useKept(`recipe ${existing?.id ?? 'new'}`, { form, components }, (old) => { setForm(old.form); setComponents(old.components); });
  const [error, setError] = useState('');
  const [busy, run] = useAction({ once: true, onError: (err) => setError(err.message) });
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  const setComponent = (i, change) => setComponents(components.map((c, n) => (n === i ? { ...c, ...change } : c)));
  const costOf = (c) => (c.material ? num(c.qty) * (1 + num(c.scrapPct) / 100) * (rates[c.material] || 0) : 0);
  const cost = components.reduce((s, c) => s + costOf(c), 0);
  const back = () => navigate(HOME);

  const save = (e) => {
    e.preventDefault();
    setError('');
    run(async () => {
      const result = await post('/boms', {
        id: existing?.id ?? null, bomNo, name: form.name, productId: Number(form.productId), outputQty: num(form.outputQty), description: form.description.trim(),
        components: components.map((c) => ({ material: c.material, qty: num(c.qty), scrapPct: num(c.scrapPct) }))
      });
      kept.clear();
      toast(existing ? `${bomNo} updated.` : `${result.bomNo || bomNo} saved.`, 'success');
      back();
    });
  };

  return (
    <div className="card bom-form-card">
      <div className="form-head">
        <h3>{existing ? `Edit ${existing.bom_no}` : 'New Bill of Materials'}</h3>
        <button type="button" className="icon-btn" aria-label="Close" onClick={back}>✕</button>
      </div>
      <KeptEntry kept={kept} />
      <form id="bom-form" noValidate onSubmit={save}>
        <div className="zoho-row highlight">
          <label htmlFor="bom-name" className="req">Name</label>
          <input type="text" id="bom-name" maxLength={80} placeholder="e.g. RS-1 rapid setting emulsion" {...bind('name')} />
        </div>
        <div className="zoho-grid">
          <div className="zoho-row">
            <label htmlFor="bom-no" className="req">Bill of Material#</label>
            <input type="text" id="bom-no" value={bomNo} readOnly />
          </div>
          <div className="zoho-row">
            <label htmlFor="bom-product" className="req">Item to Produce</label>
            <PickList kind="product" id="bom-product" blank="Select an item to produce" value={form.productId} options={products.map((p) => [p.id, p.name])} refresh={refresh} onPick={(productId) => setForm({ ...form, productId })} />
          </div>
          <div className="zoho-row">
            <label htmlFor="bom-qty" className="req">Quantity</label>
            <div className="input-suffix"><input type="number" id="bom-qty" min="0" step="0.1" {...bind('outputQty')} /><span>MT output</span></div>
          </div>
          <div className="zoho-row" />
          <div className="zoho-row">
            <label htmlFor="bom-desc">Description</label>
            <textarea id="bom-desc" maxLength={500} rows={3} placeholder="Max. 500 characters" {...bind('description')} />
          </div>
        </div>

        <div className="subtabs small" style={{ marginTop: 20 }}><button type="button" className="subtab active">Components</button></div>
        <h4 className="section-title req">Add Component</h4>
        <div className="table-wrap">
          <table className="edit-table">
            <thead>
              <tr><th style={{ width: 40 }}>#</th><th>Name</th><th className="num" style={{ width: 140 }}>Quantity</th><th className="num" style={{ width: 150 }}>Scrap percentage</th><th style={{ width: 80 }}>Unit</th><th className="num" style={{ width: 140 }}>Est. cost</th><th style={{ width: 44 }} /></tr>
            </thead>
            <tbody id="bom-comps">
              {components.map((c, i) => (
                <tr key={i}>
                  <td className="row-num">{i + 1}</td>
                  <td>
                    <PickList kind="material" className="bc-mat" aria-label="Component" blank="Select or add a component" value={c.material} options={MATERIALS.map((m) => [m.name, m.name])} nameOf={(f) => cleanName(f.name)} refresh={refresh} onPick={(material) => setComponent(i, { material })} />
                  </td>
                  <td className="num"><input type="number" className="bc-qty" min="0" step="0.01" aria-label="Quantity" value={c.qty} onChange={(e) => setComponent(i, { qty: e.target.value })} /></td>
                  <td className="num"><div className="input-suffix"><input type="number" className="bc-scrap" min="0" max="50" step="0.1" aria-label="Scrap percentage" value={c.scrapPct} onChange={(e) => setComponent(i, { scrapPct: e.target.value })} /><span>%</span></div></td>
                  <td className="bc-unit">{c.material && materialInfo(c.material).unit}</td>
                  <td className="num bc-cost">{c.material ? formatINR(costOf(c)) : '—'}</td>
                  <td><button type="button" className="icon-btn danger" aria-label="Remove component" onClick={() => setComponents(components.length > 1 ? components.filter((_, n) => n !== i) : [BLANK])}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-soft btn-sm" id="bom-add-comp" style={{ marginTop: 10 }} onClick={() => setComponents([...components, BLANK])}>⊕ Add Component</button>

        <div className="bom-summary">
          <div><span className="kpi-label">Material cost for this BOM</span><strong>{formatINR(cost)}</strong></div>
          <div><span className="kpi-label">Cost per MT of output</span><strong>{num(form.outputQty) > 0 ? formatINR(cost / num(form.outputQty)) : '—'}</strong></div>
          <p className="page-subtitle">Estimated at the latest accepted landed rate for each material, including scrap.</p>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}

        <div className="form-footer">
          <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
          <button type="button" className="btn btn-outline" onClick={() => { kept.clear(); back(); }}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
