/*
 * The full-page form for a quote, sales order, delivery challan or invoice.
 *   /sales/quotes/new, /sales/quotes/5 (edit), the same for orders
 *   /sales/challans/new?so=5   from a sales order
 *   /sales/invoices/new?so=5 | ?dc=5 | ?quote=5   from a sales order, a challan or a quote
 *   /sales/invoices/new?truck=5   an extra bill for HCl and water, for the truck of challan 5
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { addDays, computeTotals } from '../../../shared/plant.js';
import { get, post, useAction, useApi } from '../api.js';
import { formatINR, formatMoney, formatMt, formatNum, num } from '../format.js';
import { Field, Loaded, toast, useForm } from '../ui.jsx';
import { TERMS, sum } from './salesParts.jsx';
import { CustomerWindow } from './salesWindows.jsx';

const KINDS = {
  quotes: {
    noLabel: 'Quote#', title: 'New quote', final: 'Save & mark as sent', stockNote: 'Projected stock if this quote ships.',
    sub: 'Quotes do not move stock. Convert an accepted quote into a sales order or an invoice.'
  },
  orders: {
    noLabel: 'Sales order#', title: 'New sales order', final: 'Save & confirm', stockNote: 'Projected stock after this order ships.',
    sub: 'Orders do not move stock. Dispatch on a delivery challan, or invoice directly when the tanker is loaded.'
  },
  challans: {
    noLabel: 'Delivery challan#', title: 'New delivery challan', final: 'Save & dispatch', stockNote: 'Stock after this challan is dispatched.',
    sub: 'Dispatching the challan deducts finished stock from the tank. The invoice raised from it will not deduct it again.'
  },
  invoices: {
    noLabel: 'Invoice#', title: 'New invoice', final: 'Save & issue invoice', stockNote: 'Stock after this invoice is issued.',
    sub: 'Issuing the invoice dispatches the goods: finished stock is deducted from the storage tank.'
  }
};

const isOpenOrder = (o) => ['Draft', 'Confirmed', 'Partially invoiced'].includes(o.status);
/** What is still to ship or bill on an order; empty when nothing is left. */
const linesLeft = (o) => o.remaining.filter((r) => r.remaining > 0).map((r) => ({ productId: r.productId, qty: r.remaining, rate: r.rate }));

// The document this form starts from. missing: the address names one that is not (or no longer) open for this.
function findSource(tab, ctx, id, params) {
  const pick = (list, wanted, isOpen) => {
    const doc = list.find((x) => x.id === Number(wanted) && isOpen(x));
    return doc ? { doc } : { missing: true };
  };
  if (id !== 'new') {
    if (tab === 'orders') return { ...pick(ctx.orders, id, isOpenOrder), editing: true };
    if (tab === 'quotes') return { ...pick(ctx.quotes, id, (q) => ['Draft', 'Sent'].includes(q.status)), editing: true };
    return { missing: true };
  }
  if (['challans', 'invoices'].includes(tab) && params.get('so')) return { ...pick(ctx.orders, params.get('so'), (o) => isOpenOrder(o) && linesLeft(o).length > 0), from: 'so' };
  if (tab === 'invoices' && params.get('dc')) return { ...pick(ctx.challans, params.get('dc'), (d) => ['Dispatched', 'Delivered'].includes(d.status)), from: 'dc' };
  if (tab === 'invoices' && params.get('truck')) return { ...pick(ctx.challans, params.get('truck'), (d) => ['Dispatched', 'Delivered', 'Invoiced'].includes(d.status)), from: 'truck' };
  if (tab === 'invoices' && params.get('quote')) return { ...pick(ctx.quotes, params.get('quote'), (q) => ['Draft', 'Sent', 'Accepted'].includes(q.status)), from: 'quote' };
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
        return source.missing ? <NoLongerOpen tab={tab} /> : <Form tab={tab} ctx={ctx} source={source} />;
      }}
    </Loaded>
  );
}

function NoLongerOpen({ tab }) {
  const navigate = useNavigate();
  useEffect(() => {
    toast('That document is no longer open for this action.', 'error');
    navigate(`/sales/${tab}`, { replace: true });
  }, [navigate, tab]);
  return null;
}

const text = (value) => String(value ?? '');

function Form({ tab, ctx, source: { doc, editing, from } }) {
  const navigate = useNavigate();
  const kind = KINDS[tab];
  const { products, charges, orders, finishedStock } = ctx;
  const extra = from === 'truck'; // only HCl and water, for a truck that already left
  const challan = from === 'dc' || extra ? doc : null;
  const locked = Boolean(challan); // the customer, and the quantities of goods, are what was dispatched
  const isCharge = (id) => charges.some((c) => c.id === id);
  const [customers, setCustomers] = useState(ctx.customers);
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useAction({ once: true, onError: (err) => setError(err.message) });

  // ---------- Values ----------

  const newLine = (product) => ({ productId: product.id, qty: '', rate: text(product.rate || '') });
  const newCharge = () => newLine(charges.find((c) => !lines.some((l) => l.productId === c.id)) || charges[0]);
  const toLines = (items) => items.map((it) => ({ productId: it.productId ?? it.product_id, qty: text(it.qty || ''), rate: text(it.rate) }));
  const termsOf = (customer) => (TERMS.some(([days]) => days === customer?.terms_days) ? customer.terms_days : null);

  const [lines, setLines] = useState(() => (extra ? charges.map(newLine) : from === 'so' ? toLines(linesLeft(doc)) : doc ? toLines(doc.items) : [newLine(products[0])]));
  const { form, set, bind } = useForm(() => {
    const customerId = doc ? doc.customer_id : customers[0]?.id;
    const terms = termsOf(customers.find((c) => c.id === customerId)) ?? 0;
    return {
      customerId: text(customerId), soId: from === 'so' ? text(doc.id) : '', date: (editing && (doc.quote_date || doc.order_date)) || ctx.today,
      expiry: editing && tab === 'quotes' ? text(doc.expiry_date) : addDays(ctx.today, 15), expected: editing && tab === 'orders' ? text(doc.expected_date) : addDays(ctx.today, 3),
      terms: text(terms), due: addDays(ctx.today, terms), vehicle: challan?.vehicle_no || '', driver: '', notes: (!extra && doc?.notes) || ''
    };
  });
  const customer = customers.find((c) => text(c.id) === form.customerId);
  const ordersOf = (customerId) => orders.filter((o) => text(o.customer_id) === customerId && isOpenOrder(o) && linesLeft(o).length);
  const setLine = (i, change) => setLines(lines.map((l, n) => (n === i ? { ...l, ...change } : l)));

  const dueFrom = (date, terms) => addDays(date || ctx.today, Number(terms));
  const pickCustomer = (id, list = customers) => {
    const terms = text(termsOf(list.find((c) => text(c.id) === id)) ?? form.terms);
    set({ customerId: id, terms, due: dueFrom(form.date, terms), soId: ordersOf(id).some((o) => text(o.id) === form.soId) ? form.soId : '' });
  };
  const pickOrder = (id) => {
    const order = orders.find((o) => text(o.id) === id);
    set({ soId: id, notes: order?.notes || form.notes });
    if (order) setLines(toLines(linesLeft(order)));
  };
  const customerAdded = async (id) => {
    const fresh = await get('/sales');
    setCustomers(fresh.customers);
    pickCustomer(text(id), fresh.customers);
    setAddingCustomer(false);
    toast('Customer saved.', 'success');
  };

  // ---------- Totals and stock ----------

  const items = lines.map((l) => ({ productId: l.productId, qty: num(l.qty), rate: num(l.rate) }));
  const totals = computeTotals(items, customer?.state || '');
  const tankOf = (line) => products.find((p) => p.id === line.productId)?.tank_category;
  const stock = (tank) => finishedStock[tank] || 0;
  const need = (tank) => sum(items.filter((it) => tankOf(it) === tank), (it) => it.qty);
  const TANKS = [['finished_emulsion', 'Emulsion'], ['finished_pmb', 'PMB']];
  const movesStock = (tab === 'challans' || (tab === 'invoices' && !locked)) && lines.some((l) => !isCharge(l.productId));
  const short = locked ? [] : TANKS.filter(([tank]) => need(tank) > stock(tank) + 1e-9);

  // ---------- Saving ----------

  const save = (final) => {
    setError('');
    run(async () => {
      const common = { customerId: Number(form.customerId), notes: form.notes.trim(), items };
      const soId = form.soId ? Number(form.soId) : null;
      const saved = (message) => toast(message, 'success');
      if (tab === 'invoices') {
        const r = await post('/invoices', {
          ...common, soId: locked ? null : soId, dcId: from === 'dc' ? doc.id : null, forDcId: extra ? doc.id : null, quoteId: from === 'quote' ? doc.id : null,
          invoiceDate: form.date, dueDate: form.due, vehicleNo: form.vehicle.trim(), issue: final
        });
        saved(final ? `${r.invoiceNo} issued.${movesStock ? ' Stock dispatched.' : ''}` : `${r.invoiceNo} saved as draft.`);
        navigate(`/sales/invoices?open=${r.invoiceId}`);
        return;
      }
      if (tab === 'orders') {
        const r = await post('/sales-orders', { ...common, id: editing ? doc.id : null, orderDate: form.date, expectedDate: form.expected, status: final ? 'Confirmed' : 'Draft' });
        saved(`${r.soNo} ${final ? 'confirmed' : 'saved as draft'}.`);
      } else if (tab === 'quotes') {
        const r = await post('/quotes', { ...common, id: editing ? doc.id : null, quoteDate: form.date, expiryDate: form.expiry, status: final ? 'Sent' : 'Draft' });
        saved(`${r.quoteNo} ${final ? 'marked as sent' : 'saved as draft'}.`);
      } else {
        const r = await post('/challans', { ...common, soId, dcDate: form.date, vehicleNo: form.vehicle.trim(), driver: form.driver.trim(), dispatch: final });
        saved(`${r.dcNo} ${final ? 'dispatched. Stock deducted.' : 'saved as draft.'}`);
      }
      navigate(`/sales/${tab}`);
    });
  };

  // ---------- Page ----------

  const back = () => navigate(`/sales/${tab}`);
  const docNo = { quotes: editing ? doc.quote_no : ctx.nextQuoteNo, orders: editing ? doc.so_no : ctx.nextSoNo, challans: ctx.nextDcNo, invoices: ctx.nextInvoiceNo }[tab];
  const fromNo = from && { so: doc.so_no, dc: doc.dc_no, quote: doc.quote_no }[from];
  const title = extra ? `HCl / water bill for ${doc.vehicle_no || doc.dc_no}` : editing ? `Edit ${docNo}` : fromNo ? `${kind.title} from ${fromNo}` : kind.title;

  const orderField = (
    <Field label="Against sales order">
      <select id="d-so" value={form.soId} onChange={(e) => pickOrder(e.target.value)}>
        <option value="">None</option>
        {ordersOf(form.customerId).map((o) => <option key={o.id} value={o.id}>{o.so_no} · {formatMt(sum(linesLeft(o), (l) => l.qty))} MT left</option>)}
      </select>
    </Field>
  );
  const vehicleField = <Field label="Vehicle / tanker no."><input type="text" id="d-vehicle" placeholder="MH-12-TR-0000" {...bind('vehicle')} /></Field>;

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
        <form id="doc-form" className="card" noValidate onSubmit={(e) => { e.preventDefault(); save(true); }}>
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
              {tab === 'quotes' && (
                <>
                  <Field label="Quote date"><input type="date" id="d-date" {...bind('date')} /></Field>
                  <Field label="Expiry date"><input type="date" id="d-expiry" {...bind('expiry')} /></Field>
                </>
              )}
              {tab === 'orders' && (
                <>
                  <Field label="Order date"><input type="date" id="d-date" {...bind('date')} /></Field>
                  <Field label="Expected shipment date"><input type="date" id="d-expected" {...bind('expected')} /></Field>
                </>
              )}
              {tab === 'challans' && (
                <>
                  <Field label="Challan date"><input type="date" id="d-date" {...bind('date')} /></Field>
                  {orderField}
                  {vehicleField}
                  <Field label="Driver"><input type="text" id="d-driver" placeholder="Optional" {...bind('driver')} /></Field>
                </>
              )}
              {tab === 'invoices' && (
                <>
                  <Field label="Invoice date"><input type="date" id="d-date" value={form.date} onChange={(e) => set({ date: e.target.value, due: dueFrom(e.target.value, form.terms) })} /></Field>
                  <Field label="Terms"><select id="d-terms" value={form.terms} onChange={(e) => set({ terms: e.target.value, due: dueFrom(form.date, e.target.value) })}>{TERMS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}</select></Field>
                  <Field label="Due date"><input type="date" id="d-due" {...bind('due')} /></Field>
                  {locked ? <Field label="Delivery challan"><input type="text" readOnly value={[challan.dc_no, challan.so_no].filter(Boolean).join(' · ')} /></Field> : orderField}
                  {vehicleField}
                </>
              )}
            </div>
          </div>

          <div className="form-section">
            <h3 className="section-title">Item table</h3>
            <div className="table-wrap">
              <table className="edit-table">
                <thead><tr><th style={{ width: 36 }}>#</th><th className="item-col">Item</th><th className="num" style={{ width: 90 }}>In stock</th><th className="num" style={{ width: 140 }}>Qty</th><th className="num" style={{ width: 120 }}>Rate (₹)</th><th className="num" style={{ width: 120 }}>Amount</th><th style={{ width: 44 }} /></tr></thead>
                <tbody id="d-lines">
                  {lines.map((l, i) => {
                    const charge = isCharge(l.productId);
                    const fixed = locked && !charge;
                    const choices = locked ? (charge ? charges : products) : tab === 'invoices' ? [...products, ...charges] : products;
                    return (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        <td>
                          <select className="dl-prod" aria-label="Item" disabled={fixed} value={l.productId} onChange={(e) => { const p = choices.find((x) => x.id === Number(e.target.value)); setLine(i, { productId: p.id, rate: text(p.rate || '') }); }}>
                            {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </td>
                        <td className="num page-subtitle">{charge ? '—' : `${formatNum(stock(tankOf(l)), 1)} MT`}</td>
                        <td className="num"><div className="input-suffix"><input type="number" className="dl-qty" min="0" step="0.001" placeholder="0.00" aria-label="Quantity" readOnly={fixed} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /><span>{charge ? charges.find((c) => c.id === l.productId).unit : 'MT'}</span></div></td>
                        <td className="num"><input type="number" className="dl-rate" min="0" step={charge ? '0.01' : '1'} aria-label="Rate" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></td>
                        <td className="num dl-amt">{formatINR(num(l.qty) * num(l.rate))}</td>
                        <td>{!fixed && <button type="button" className="icon-btn danger dl-del" aria-label="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, n) => n !== i) : [newLine(extra ? charges[0] : products[0])])}>✕</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="line-buttons">
              {!locked && <button type="button" className="btn btn-soft btn-sm" id="d-add-line" onClick={() => setLines([...lines, newLine(products.find((p) => !lines.some((l) => l.productId === p.id)) || products[0])])}>⊕ Add another line</button>}
              {tab === 'invoices' && <button type="button" className="btn btn-soft btn-sm" id="d-add-charge" onClick={() => setLines([...lines, newCharge()])}>⊕ Add HCl / water</button>}
            </div>
            {short.length > 0 && (
              <div id="d-stock-warn" className="form-warning">
                {short.map(([tank, label]) => `${label}: ${formatNum(need(tank), 2)} MT needed, only ${formatNum(stock(tank), 2)} MT in the tank.${movesStock ? ' This cannot be dispatched until more is produced.' : ''}`).join(' ')}
              </div>
            )}
          </div>

          <Field label={['invoices', 'quotes'].includes(tab) ? 'Customer notes' : 'Notes'}><textarea id="d-notes" rows={2} maxLength={300} placeholder="Shown on the document" {...bind('notes')} /></Field>
          {error && <div id="d-error" className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

          <div className="form-footer">
            <button type="button" className="btn btn-outline" id="d-draft" data-once disabled={busy} onClick={() => save(false)}>Save as draft</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{kind.final}</button>
            <button type="button" className="btn btn-ghost" id="d-cancel" onClick={back}>Cancel</button>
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
    </>
  );
}
