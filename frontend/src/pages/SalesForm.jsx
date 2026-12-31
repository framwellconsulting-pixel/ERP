/*
 * The full-page form for a new delivery challan or invoice.
 *   /sales/challans/new
 *   /sales/invoices/new, or ?dc=5 from a challan
 *   /sales/invoices/new?truck=5   an extra bill (HCl, water, …) for the truck of challan 5
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { LINES, addDays, computeTotals } from '../../../shared/plant.js';
import { get, post, useAction, useApi } from '../api.js';
import { formatINR, formatMoney, formatNum, num } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { Field, Loaded, toast, useForm } from '../ui.jsx';
import { BillShipFields, TERMS, addressesOf, sum } from './salesParts.jsx';
import { CustomerWindow, ItemWindow } from './salesWindows.jsx';
import { PickList } from './setupWindows.jsx';

const KINDS = {
  challans: {
    noLabel: 'Delivery challan#', title: 'New delivery challan', final: 'Save & dispatch', stockNote: 'Stock after this challan is dispatched.',
    sub: 'Dispatching the challan deducts finished stock from the tank. The invoice raised from it will not deduct it again.'
  },
  invoices: {
    noLabel: 'Invoice#', title: 'New invoice', final: 'Save & issue invoice', stockNote: 'Stock after this invoice is issued.',
    sub: 'Issuing the invoice dispatches the goods: finished stock is deducted from the storage tank.'
  }
};

// The document this form starts from. missing: the address names one that is not (or no longer) open for this.
function findSource(tab, ctx, id, params) {
  const pick = (list, wanted, isOpen) => {
    const doc = list.find((x) => x.id === Number(wanted) && isOpen(x));
    return doc ? { doc } : { missing: true };
  };
  if (id !== 'new') return { missing: true };
  if (tab === 'invoices' && params.get('dc')) return { ...pick(ctx.challans, params.get('dc'), (d) => ['Dispatched', 'Delivered'].includes(d.status)), from: 'dc' };
  if (tab === 'invoices' && params.get('truck')) return { ...pick(ctx.challans, params.get('truck'), (d) => ['Dispatched', 'Delivered', 'Invoiced'].includes(d.status)), from: 'truck' };
  return {};
}

export default function SalesForm({ tab }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const q = useApi('/sales');
  return (
    <Loaded q={q}>
      {(ctx) => {
        const source = findSource(tab, ctx, id, params);
        // A challan is for goods. An invoice can also be for HCl, water or an item added here.
        if (tab === 'challans' && !ctx.products.length) return <NoProducts />;
        return source.missing ? <NoLongerOpen tab={tab} /> : <Form tab={tab} ctx={ctx} source={source} refresh={q.refresh} />;
      }}
    </Loaded>
  );
}

const NoProducts = () => (
  <div className="card">
    <h2>New delivery challan</h2>
    <p className="page-subtitle">No products are set up yet, so there is nothing to dispatch.</p>
  </div>
);

function NoLongerOpen({ tab }) {
  const navigate = useNavigate();
  useEffect(() => {
    toast('That document is no longer open for this action.', 'error');
    navigate(`/sales/${tab}`, { replace: true });
  }, [navigate, tab]);
  return null;
}

const text = (value) => String(value ?? '');

function Form({ tab, ctx, refresh, source: { doc, from } }) {
  const navigate = useNavigate();
  const kind = KINDS[tab];
  const { products, finishedStock } = ctx;
  const [charges, setCharges] = useState(ctx.charges); // items that are only billed: HCl, water and those added here
  const extra = from === 'truck'; // no goods, for a truck that already left
  const challan = from === 'dc' || extra ? doc : null;
  const locked = Boolean(challan); // the customer, and the quantities of goods, are what was dispatched
  const isCharge = (id) => charges.some((c) => c.id === id);
  const [customers, setCustomers] = useState(ctx.customers);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useAction({ once: true, onError: (err) => setError(err.message) });

  // ---------- Values ----------

  const newLine = (product) => ({ productId: product.id, qty: '', rate: text(product.rate || '') });
  // The goods of a challan are fixed, so only other items can be added to them.
  const addable = locked ? charges : tab === 'invoices' ? [...products, ...charges] : products;
  const nextLine = () => newLine(addable.find((p) => !lines.some((l) => l.productId === p.id)) || addable[0]);
  const toLines = (items) => items.map((it) => ({ productId: it.product_id, qty: text(it.qty || ''), rate: text(it.rate) }));
  const termsOf = (customer) => customer?.terms_days ?? null;

  const [lines, setLines] = useState(() => (extra ? [newLine(charges[0])] : doc ? toLines(doc.items) : [newLine(addable[0])]));
  const { form, set, bind } = useForm(() => {
    const customerId = doc ? doc.customer_id : customers[0]?.id;
    const terms = termsOf(customers.find((c) => c.id === customerId)) ?? 0;
    // An extra bill starts like the invoice of the same truck, so both carry the same GST.
    const start = (extra && ctx.invoices.find((i) => i.dc_id === doc.id)) || doc || customers.find((c) => c.id === customerId);
    return {
      ...(start && addressesOf(start)), customerId: text(customerId), date: ctx.today, terms: text(terms), due: addDays(ctx.today, terms), vehicle: challan?.vehicle_no || '', driver: '', notes: (!extra && doc?.notes) || ''
    };
  });
  const kept = useKept(`${tab} ${from || 'new'} ${doc?.id ?? ''}`, { form, lines }, (old) => {
    set(old.form);
    const known = old.lines.filter((l) => [...products, ...charges].some((p) => p.id === l.productId));
    if (known.length) setLines(known);
  });
  const customer = customers.find((c) => text(c.id) === form.customerId);
  const setLine = (i, change) => setLines(lines.map((l, n) => (n === i ? { ...l, ...change } : l)));

  const pickItem = (i, id, added) => setLine(i, { productId: Number(id), rate: text((added || addable.find((p) => p.id === Number(id))).rate || '') });

  const dueFrom = (date, terms) => addDays(date || ctx.today, Number(terms));
  const pickCustomer = (id, list = customers) => {
    const picked = list.find((c) => text(c.id) === id);
    const terms = text(termsOf(picked) ?? form.terms);
    set({ ...addressesOf(picked), customerId: id, terms, due: dueFrom(form.date, terms) });
  };
  const customerAdded = async (id) => {
    const fresh = await get('/sales');
    setCustomers(fresh.customers);
    pickCustomer(text(id), fresh.customers);
    setAddingCustomer(false);
    toast('Customer saved.', 'success');
  };

  const itemAdded = async (id) => {
    const fresh = (await get('/sales')).charges;
    setCharges(fresh);
    // It takes the place of a last line that has no quantity yet.
    const last = lines[lines.length - 1];
    const keep = last.qty === '' ? lines.slice(0, -1) : lines;
    setLines([...keep, newLine(fresh.find((c) => c.id === id))]);
    setAddingItem(false);
    toast('Item saved.', 'success');
  };

  // ---------- Totals and stock ----------

  const items = lines.map((l) => ({ productId: l.productId, qty: num(l.qty), rate: num(l.rate) }));
  const totals = computeTotals(items, form.billTo?.state);
  const tankOf = (line) => products.find((p) => p.id === line.productId)?.tank_category;
  const stock = (tank) => finishedStock[tank] || 0;
  const need = (tank) => sum(items.filter((it) => tankOf(it) === tank), (it) => it.qty);
  const TANKS = LINES.filter((l) => products.some((p) => p.tank_category === l.output)).map((l) => [l.output, l.name]);
  const movesStock = (tab === 'challans' || (tab === 'invoices' && !locked)) && lines.some((l) => !isCharge(l.productId));
  const short = locked ? [] : TANKS.filter(([tank]) => need(tank) > stock(tank) + 1e-9);

  // ---------- Saving ----------

  const save = (final) => {
    setError('');
    run(async () => {
      const common = { customerId: Number(form.customerId), notes: form.notes.trim(), items, billTo: form.billTo, shipTo: form.shipTo };
      const saved = (message) => { kept.clear(); toast(message, 'success'); };
      if (tab === 'invoices') {
        const r = await post('/invoices', {
          ...common, dcId: from === 'dc' ? doc.id : null, forDcId: extra ? doc.id : null,
          invoiceDate: form.date, dueDate: form.due, vehicleNo: form.vehicle.trim(), issue: final
        });
        saved(final ? `${r.invoiceNo} issued.${movesStock ? ' Stock dispatched.' : ''}` : `${r.invoiceNo} saved as draft.`);
        navigate(`/sales/invoices?open=${r.invoiceId}`);
        return;
      }
      const r = await post('/challans', { ...common, dcDate: form.date, vehicleNo: form.vehicle.trim(), driver: form.driver.trim(), dispatch: final });
      saved(`${r.dcNo} ${final ? 'dispatched. Stock deducted.' : 'saved as draft.'}`);
      navigate(`/sales/${tab}`);
    });
  };

  // ---------- Page ----------

  const back = () => navigate(`/sales/${tab}`);
  // Invoice numbers start again on 1 April, by the date of the invoice.
  const yearOf = (date) => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  const docNo = tab === 'challans' ? ctx.nextDcNo : yearOf(form.date) === yearOf(ctx.today) ? ctx.nextInvoiceNo : 'Given when saved';
  const title = extra ? `Extra bill for ${doc.vehicle_no || doc.dc_no}` : doc ? `${kind.title} from ${doc.dc_no}` : kind.title;

  const vehicleField = <Field label="Vehicle / tanker no."><input type="text" id="d-vehicle" maxLength={30} placeholder="MH-12-TR-0000" {...bind('vehicle')} /></Field>;

  return (
    <>
      <div className="page-header">
        <div>
          <h2>{title}</h2>
          <p className="page-subtitle">{extra ? 'A separate invoice for the same truck. It moves no stock.' : locked ? 'Goods already left on the delivery challan, so this invoice does not deduct stock again. Quantities are locked to what was dispatched; rates can still be adjusted.' : kind.sub}</p>
        </div>
        <button type="button" className="icon-btn" id="doc-close" aria-label="Close" onClick={back}>✕</button>
      </div>
      <div className="workspace-split">
        {/* No submit button in here: with one, Enter in any field would dispatch the goods or issue the invoice. */}
        <form id="doc-form" className="card" noValidate onSubmit={(e) => e.preventDefault()}>
          <KeptEntry kept={kept} />
          <div className="form-section">
            <div className="form-grid-3">
              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <label htmlFor="d-customer">Customer name</label>
                <div className="inline-field">
                  <select id="d-customer" disabled={locked} value={form.customerId} onChange={(e) => pickCustomer(e.target.value)}>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                  {!locked && <button type="button" className="btn btn-outline btn-sm" id="d-new-cust" onClick={() => setAddingCustomer(true)}>+ New</button>}
                </div>
                <div className="field-hint" id="d-cust-info">
                  {customer && <>GSTIN {customer.gstin || 'unregistered'} · {customer.state} · {customer.terms_days ? `Net ${customer.terms_days}` : 'Due on receipt'}{customer.outstanding > 0 && <> · <span className="text-danger">{formatINR(customer.outstanding)} outstanding</span></>}</>}
                </div>
              </div>
              <Field label={kind.noLabel}><input type="text" id="d-no" value={docNo} readOnly /></Field>
            </div>
            <div className="form-grid-3" style={{ marginTop: 12 }}>
              {tab === 'challans' && (
                <>
                  <Field label="Challan date"><input type="date" id="d-date" {...bind('date')} /></Field>
                  {vehicleField}
                  <Field label="Driver"><input type="text" id="d-driver" maxLength={60} placeholder="Optional" {...bind('driver')} /></Field>
                </>
              )}
              {tab === 'invoices' && (
                <>
                  <Field label="Invoice date"><input type="date" id="d-date" value={form.date} onChange={(e) => set({ date: e.target.value, due: dueFrom(e.target.value, form.terms) })} /></Field>
                  <Field label="Terms"><select id="d-terms" value={form.terms} onChange={(e) => set({ terms: e.target.value, due: dueFrom(form.date, e.target.value) })}>{(TERMS.some(([days]) => text(days) === form.terms) ? TERMS : [...TERMS, [form.terms, `Net ${form.terms}`]]).map(([days, label]) => <option key={days} value={days}>{label}</option>)}</select></Field>
                  <Field label="Due date"><input type="date" id="d-due" {...bind('due')} /></Field>
                  {locked && <Field label="Delivery challan"><input type="text" readOnly value={[challan.dc_no, challan.so_no].filter(Boolean).join(' · ')} /></Field>}
                  {vehicleField}
                </>
              )}
            </div>
          </div>

          {form.billTo && <div className="form-section"><BillShipFields value={form} set={set} /></div>}

          <div className="form-section">
            <h3 className="section-title">Item table</h3>
            <div className="table-wrap">
              <table className="edit-table">
                <thead><tr><th style={{ width: 36 }}>#</th><th className="item-col">Item</th><th className="num" style={{ width: 90 }}>In stock</th><th className="num" style={{ width: 140 }}>Qty</th><th className="num" style={{ width: 120 }}>Rate (₹)</th><th className="num" style={{ width: 120 }}>Amount</th><th style={{ width: 44 }} /></tr></thead>
                <tbody id="d-lines">
                  {lines.map((l, i) => {
                    const charge = isCharge(l.productId);
                    const fixed = locked && !charge;
                    const choices = fixed ? products : addable;
                    return (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        <td>
                          {locked ? (
                            <select className="dl-prod" aria-label="Item" disabled={fixed} value={l.productId} onChange={(e) => pickItem(i, e.target.value)}>{choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                          ) : <PickList kind="product" className="dl-prod" aria-label="Item" value={l.productId} options={choices.map((p) => [p.id, p.name])} refresh={refresh} onPick={(id, added) => pickItem(i, id, added)} />}
                        </td>
                        <td className="num page-subtitle">{charge ? '—' : `${formatNum(stock(tankOf(l)), 1)} MT`}</td>
                        <td className="num"><div className="input-suffix"><input type="number" className="dl-qty" min="0" step="0.001" placeholder="0.00" aria-label="Quantity" readOnly={fixed} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /><span>{charge ? charges.find((c) => c.id === l.productId).unit : 'MT'}</span></div></td>
                        <td className="num"><input type="number" className="dl-rate" min="0" step={charge ? '0.01' : '1'} aria-label="Rate" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></td>
                        <td className="num dl-amt">{formatINR(num(l.qty) * num(l.rate))}</td>
                        <td>{!fixed && <button type="button" className="icon-btn danger dl-del" aria-label="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, n) => n !== i) : [newLine(addable[0])])}>✕</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="line-buttons">
              <button type="button" className="btn btn-soft btn-sm" id="d-add-line" onClick={() => setLines([...lines, nextLine()])}>⊕ Add another line</button>
              {tab === 'invoices' && <button type="button" className="btn btn-outline btn-sm" id="d-new-item" onClick={() => setAddingItem(true)}>+ New item</button>}
            </div>
            {short.length > 0 && (
              <div id="d-stock-warn" className="form-warning">
                {short.map(([tank, label]) => `${label}: ${formatNum(need(tank), 2)} MT needed, only ${formatNum(stock(tank), 2)} MT in the tank.${movesStock ? ' This cannot be dispatched until more is produced.' : ''}`).join(' ')}
              </div>
            )}
          </div>

          <Field label={tab === 'invoices' ? 'Customer notes' : 'Notes'}><textarea id="d-notes" rows={2} maxLength={300} placeholder="Shown on the document" {...bind('notes')} /></Field>
          {error && <div id="d-error" className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

          <div className="form-footer">
            <button type="button" className="btn btn-outline" id="d-draft" data-once disabled={busy} onClick={() => save(false)}>Save as draft</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>{kind.final}</button>
            <button type="button" className="btn btn-ghost" id="d-cancel" onClick={() => { kept.clear(); back(); }}>Cancel</button>
          </div>
        </form>

        <div className="side-stack">
          <div className="card">
            <h3 className="card-title">Summary</h3>
            <div id="d-totals">
              <div className="cost-row"><span>Sub total</span><span>{formatMoney(totals.subtotal)}</span></div>
              {totals.intra ? (
                <>
                  <div className="cost-row"><span>CGST 9%</span><span>{formatMoney(totals.cgst)}</span></div>
                  <div className="cost-row"><span>SGST 9%</span><span>{formatMoney(totals.sgst)}</span></div>
                </>
              ) : <div className="cost-row"><span>IGST 18%</span><span>{formatMoney(totals.igst)}</span></div>}
              <div className="cost-row total"><span>Total (₹)</span><span>{formatMoney(totals.total)}</span></div>
              <p className="page-subtitle" style={{ marginTop: 8 }}>{!extra && `${formatNum(sum(items.filter((it) => !isCharge(it.productId)), (it) => it.qty), 2)} MT of goods · `}{totals.intra ? 'intra-state' : 'inter-state'} supply{tab === 'challans' && ' · value shown for the e-way bill'}</p>
            </div>
          </div>
          {!extra && <div className="card">
            <h3 className="card-title">Finished stock</h3>
            <div id="d-stock">
              {TANKS.map(([tank, label]) => <div key={tank} className="cost-row"><span>{label} storage</span><span>{formatNum(stock(tank), 1)} → <strong>{formatNum(locked ? stock(tank) : Math.max(0, stock(tank) - need(tank)), 1)} MT</strong></span></div>)}
              <p className="page-subtitle" style={{ marginTop: 8 }}>{locked ? 'Already deducted when the challan was dispatched.' : kind.stockNote}</p>
            </div>
          </div>}
        </div>
      </div>
      {addingCustomer && <CustomerWindow s={{ close: () => setAddingCustomer(false) }} onSaved={customerAdded} />}
      {addingItem && <ItemWindow close={() => setAddingItem(false)} onSaved={itemAdded} />}
    </>
  );
}
