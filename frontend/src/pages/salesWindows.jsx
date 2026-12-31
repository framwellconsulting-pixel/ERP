// The pop-up windows of the sales pages. s: see Sales.jsx.
import { COMPANY_STATE, ITEM_UNITS, PAYMENT_MODES, computeTotals, taxStateOf } from '../../../shared/plant.js';
import { post, useApi } from '../api.js';
import { amountInWords, exactQty, formatDate, formatINR, formatMoney, formatMt, num, today } from '../format.js';
import { Field, FormModal, Modal, useForm } from '../ui.jsx';
import { BillShipFields, Status, TERMS, addressesOf, hasGoods, isOpenInvoice, issuedText, useSend } from './salesParts.jsx';

// The GSTIN of the plant is still to be filled in. A tax invoice needs it.
const COMPANY = { name: 'Petrochem Specialities & Bitumens Pvt. Ltd.', address: 'G-13, 14, 29 and 30, Kotwan Industrial Area, Kosi Kalan, Mathura, Uttar Pradesh', gstin: '' };
const gap = { marginTop: 12 };

/** A new customer, or the one to edit. onSaved gets the customer's id. */
export function CustomerWindow({ s, customer, onSaved }) {
  const { form, set, bind } = useForm(customer
    ? { ...addressesOf(customer), termsDays: String(customer.terms_days), phone: customer.phone || '' }
    : { billTo: { name: '', address: '', city: '', state: COMPANY_STATE, gstin: '' }, shipTo: null, termsDays: '30', phone: '' });
  const terms = TERMS.some(([days]) => String(days) === form.termsDays) ? TERMS : [...TERMS, [form.termsDays, `Net ${form.termsDays}`]];
  const save = async () => {
    const { customerId } = await post('/customers', { id: customer?.id, ...form.billTo, shipTo: form.shipTo, phone: form.phone.trim(), termsDays: Number(form.termsDays) });
    await onSaved(customerId);
  };
  return (
    <FormModal id="cust-form" title={customer ? `Edit ${customer.name}` : 'New customer'} wide submit="Save customer" onSave={save} onClose={s.close}>
      <BillShipFields value={form} set={set} />
      <div className="form-grid-2" style={gap}>
        <Field label="Payment terms"><select id="c-terms" {...bind('termsDays')}>{terms.map(([days, label]) => <option key={days} value={days}>{label}</option>)}</select></Field>
        <Field label="Phone"><input type="text" id="c-phone" maxLength={30} {...bind('phone')} /></Field>
      </div>
      {customer && <p className="page-subtitle" style={gap}>Challans and invoices already saved keep the addresses they have.</p>}
    </FormModal>
  );
}

/** A new item for invoices, kept in the list for later ones. onSaved gets its id. */
export function ItemWindow({ close, onSaved }) {
  const { form, bind } = useForm({ name: '', unit: ITEM_UNITS[0], rate: '', hsn: '' });
  const save = async () => {
    const { itemId } = await post('/items', form);
    await onSaved(itemId);
  };
  return (
    <FormModal id="item-form" title="New item" submit="Save item" onSave={save} onClose={close}>
      <Field label="Item name"><input type="text" id="item-name" autoFocus maxLength={80} {...bind('name')} /></Field>
      <div className="form-grid-3" style={gap}>
        <Field label="Unit"><select id="item-unit" {...bind('unit')}>{ITEM_UNITS.map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Usual rate (₹)"><input type="number" id="item-rate" min="0" step="0.01" placeholder="Optional" {...bind('rate')} /></Field>
        <Field label="HSN / SAC code"><input type="text" id="item-hsn" maxLength={8} placeholder="Optional" {...bind('hsn')} /></Field>
      </div>
      <p className="page-subtitle" style={gap}>Saved in the item list for every later invoice. It is billed with 18% GST and does not change stock.</p>
    </FormModal>
  );
}

/** Bill to and ship to of a saved document. kind: 'challans' or 'invoices'. */
export function AddressWindow({ s, kind, doc }) {
  const { form, set } = useForm(addressesOf(doc));
  const no = kind === 'challans' ? doc.dc_no : doc.invoice_no;
  const save = async () => {
    await post(`/${kind}/${doc.id}/addresses`, form);
    s.done(`Addresses of ${no} saved.`);
  };
  return (
    <FormModal id="address-form" title={`Bill to and ship to · ${no}`} wide submit="Save addresses" onSave={save} onClose={s.close}>
      <p className="page-subtitle" style={{ marginBottom: 14 }}>The customer who owes the money stays {doc.customer_name}.</p>
      <BillShipFields value={form} set={set} />
    </FormModal>
  );
}

// A draft can be saved before the tanker is known, so ask for it when the goods leave.
export function DispatchWindow({ s, challan }) {
  const { form, bind } = useForm({ vehicleNo: '' });
  const save = async () => {
    await post(`/challans/${challan.id}/status`, { status: 'Dispatched', vehicleNo: form.vehicleNo });
    s.done(`${challan.dc_no} dispatched (stock deducted).`);
  };
  return (
    <FormModal id="veh-form" title={`Dispatch ${challan.dc_no}`} submit="Dispatch" toastErrors onSave={save} onClose={s.close}>
      <Field label="Vehicle / tanker no."><input type="text" id="veh-no" maxLength={30} autoFocus placeholder="MH-12-TR-0000" {...bind('vehicleNo')} /></Field>
      <p className="page-subtitle" style={{ marginTop: 8 }}>Dispatching takes the goods out of the storage tank.</p>
    </FormModal>
  );
}

// ---------- Payments ----------

const PaymentFields = ({ bind }) => (
  <div className="form-grid-2" style={gap}>
    <Field label="Amount received (₹)"><input type="number" id="pay-amt" min="0" step="0.01" {...bind('amount')} /></Field>
    <Field label="Payment date"><input type="date" id="pay-date" {...bind('date')} /></Field>
    <Field label="Payment mode"><select id="pay-mode" {...bind('mode')}>{PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}</select></Field>
    <Field label="Reference / UTR no."><input type="text" id="pay-ref" maxLength={60} placeholder="Optional" {...bind('reference')} /></Field>
  </div>
);
const startPayment = (invoice) => ({ amount: String(invoice.balance), date: today(), mode: PAYMENT_MODES[0], reference: '' });
const savePayment = (invoiceId, form) => post('/payments', { invoiceId: Number(invoiceId), amount: num(form.amount), date: form.date, mode: form.mode, reference: form.reference.trim() });

/** A payment for one invoice. */
export function PaymentWindow({ s, invoice }) {
  const { form, bind } = useForm(startPayment(invoice));
  const save = async () => {
    await savePayment(invoice.id, form);
    s.done(`Payment recorded against ${invoice.invoice_no}.`);
  };
  return (
    <FormModal id="pay-form" title={`Record payment · ${invoice.invoice_no}`} submit="Save payment" toastErrors onSave={save} onClose={s.close}>
      <p className="page-subtitle" style={{ marginBottom: 14 }}>{invoice.customer_name} · Balance due <strong>{formatMoney(invoice.balance)}</strong></p>
      <PaymentFields bind={bind} />
    </FormModal>
  );
}

/** A payment for any open invoice. */
export function ReceivePaymentWindow({ s }) {
  const open = s.ctx.invoices.filter(isOpenInvoice);
  const { form, set, bind } = useForm({ invoiceId: String(open[0].id), ...startPayment(open[0]) });
  const save = async () => {
    await savePayment(form.invoiceId, form);
    s.done('Payment recorded.');
  };
  const pick = (e) => set({ invoiceId: e.target.value, amount: String(open.find((i) => String(i.id) === e.target.value).balance) });
  return (
    <FormModal id="rp-form" title="Record payment received" submit="Save payment" toastErrors onSave={save} onClose={s.close}>
      <Field label="Invoice">
        <select id="rp-inv" value={form.invoiceId} onChange={pick}>{open.map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {i.customer_name} · {formatMoney(i.balance)} due{i.display_status === 'Overdue' && ' · overdue'}</option>)}</select>
      </Field>
      <PaymentFields bind={bind} />
    </FormModal>
  );
}

// ---------- Returns and credit notes ----------

export function SalesReturnWindow({ s, invoiceId }) {
  const issued = s.ctx.invoices.filter(hasGoods);
  const { form, set, bind } = useForm({ invoiceId: String(invoiceId ?? issued[0].id), date: s.ctx.today, reason: '', restock: false, qty: {} });
  const { data: invoice } = useApi(`/invoices/${form.invoiceId}`);
  const save = async () => {
    const r = await post('/returns', {
      invoiceId: Number(form.invoiceId), date: form.date, reason: form.reason.trim(), restock: form.restock,
      items: (invoice?.returnable || []).map((l) => ({ productId: l.productId, qty: num(form.qty[l.productId]) }))
    });
    s.done(`${r.srNo} saved. ${r.cnNo} issued for ${formatINR(r.creditTotal)}.`, 'returns');
  };
  return (
    <FormModal id="sr-form" title="New sales return" wide submit="Save return & credit note" onSave={save} onClose={s.close}>
      <div className="form-grid-2">
        <Field label="Against invoice">
          <select id="sr-inv" value={form.invoiceId} onChange={(e) => set({ invoiceId: e.target.value, qty: {} })}>{issued.map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {i.customer_name}</option>)}</select>
        </Field>
        <Field label="Return date"><input type="date" id="sr-date" {...bind('date')} /></Field>
      </div>
      <div className="table-wrap" style={{ marginTop: 14 }}>
        <table className="edit-table">
          <thead><tr><th>Product</th><th className="num">Invoiced</th><th className="num">Already returned</th><th className="num" style={{ width: 150 }}>Return qty (MT)</th><th className="num">Credit (before GST)</th></tr></thead>
          <tbody id="sr-lines">
            {invoice?.returnable.map((l) => (
              <tr key={l.productId}>
                <td>{l.description}</td>
                <td className="num">{formatMt(l.invoiced)}</td>
                <td className="num">{formatMt(l.returned)}</td>
                <td className="num">
                  <input
                    type="number" className="sr-qty" aria-label={`Quantity of ${l.description} returned`} min="0" max={l.returnable} step="0.001" placeholder={`max ${formatMt(l.returnable)}`} disabled={l.returnable <= 0}
                    value={form.qty[l.productId] || ''} onChange={(e) => set({ qty: { ...form.qty, [l.productId]: e.target.value } })}
                  />
                </td>
                <td className="num sr-amt">{formatINR(num(form.qty[l.productId]) * l.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Field label="Reason" style={gap}><input type="text" id="sr-reason" maxLength={160} placeholder="e.g. breaking time out of spec, excess delivered" {...bind('reason')} /></Field>
      <label className="check-row"><input type="checkbox" id="sr-restock" checked={form.restock} onChange={(e) => set({ restock: e.target.checked })} /> Material received back at the plant: add it to the storage tank</label>
      <p className="page-subtitle">A credit note with GST is created automatically. Apply it to an open invoice or refund it from the Credit Notes tab.</p>
    </FormModal>
  );
}

export function CreditNoteWindow({ s }) {
  const { customers, invoices } = s.ctx;
  const { form, set, bind } = useForm({ customerId: String(customers[0]?.id ?? ''), invoiceId: '', amount: '', date: s.ctx.today, reason: '' });
  const customer = customers.find((c) => String(c.id) === form.customerId);
  const invoice = invoices.find((i) => String(i.id) === form.invoiceId);
  const totals = computeTotals([{ qty: 1, rate: num(form.amount) }], invoice ? taxStateOf(invoice) : customer?.state);
  const save = async () => {
    const { cnNo } = await post('/credit-notes', { ...form, customerId: Number(form.customerId), invoiceId: form.invoiceId ? Number(form.invoiceId) : null, amount: num(form.amount) });
    s.done(`${cnNo} created.`, 'credits');
  };
  return (
    <FormModal id="cn-form" title="New credit note" submit="Save credit note" onSave={save} onClose={s.close}>
      <div className="form-grid-2">
        <Field label="Customer"><select id="cn-cust" value={form.customerId} onChange={(e) => set({ customerId: e.target.value, invoiceId: '' })}>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Reference invoice">
          <select id="cn-inv" {...bind('invoiceId')}>
            <option value="">None</option>
            {invoices.filter((i) => i.customer_id === customer?.id && i.status !== 'Draft').map((i) => <option key={i.id} value={i.id}>{i.invoice_no}</option>)}
          </select>
        </Field>
        <Field label="Credit amount before GST (₹)"><input type="number" id="cn-amt" min="0" step="0.01" {...bind('amount')} /></Field>
        <Field label="Date"><input type="date" id="cn-date" {...bind('date')} /></Field>
      </div>
      <Field label="Reason" style={gap}><input type="text" id="cn-reason" maxLength={160} placeholder="e.g. rate difference agreed on PMB 70" {...bind('reason')} /></Field>
      <div className="doc-total-row"><span id="cn-tax">{totals.intra ? 'CGST + SGST' : 'IGST'} {formatMoney(totals.taxTotal)} · Total</span><strong id="cn-total">{formatMoney(totals.total)}</strong></div>
      <p className="page-subtitle">For goods coming back, use Sales Returns instead: it creates the credit note and can restock the tank.</p>
    </FormModal>
  );
}

const openInvoicesOf = (ctx, note) => ctx.invoices.filter((i) => i.customer_id === note.customer_id && isOpenInvoice(i));
export const creditProblem = (ctx, note) => (openInvoicesOf(ctx, note).length ? '' : `${note.customer_name} has no open invoices. Refund the credit instead, or keep it for the next invoice.`);
const CreditLeft = ({ note }) => <p className="page-subtitle" style={{ marginBottom: 14 }}>{note.customer_name} · {formatMoney(note.balance)} credit available</p>;

export function ApplyCreditWindow({ s, note }) {
  const open = openInvoicesOf(s.ctx, note);
  const suggest = (inv) => String(Math.min(note.balance, inv.balance));
  const { form, set, bind } = useForm({ invoiceId: String(open[0].id), amount: suggest(open[0]) });
  const save = async () => {
    await post(`/credit-notes/${note.id}/apply`, { invoiceId: Number(form.invoiceId), amount: num(form.amount) });
    s.done(`Credit from ${note.cn_no} applied.`);
  };
  return (
    <FormModal id="ac-form" title={`Apply ${note.cn_no}`} submit="Apply credit" toastErrors onSave={save} onClose={s.close}>
      <CreditLeft note={note} />
      <div className="form-grid-2">
        <Field label="Invoice">
          <select id="ac-inv" value={form.invoiceId} onChange={(e) => set({ invoiceId: e.target.value, amount: suggest(open.find((i) => String(i.id) === e.target.value)) })}>{open.map((i) => <option key={i.id} value={i.id}>{i.invoice_no} · {formatMoney(i.balance)} due</option>)}</select>
        </Field>
        <Field label="Amount to apply (₹)"><input type="number" id="ac-amt" min="0" step="0.01" {...bind('amount')} /></Field>
      </div>
    </FormModal>
  );
}

export function RefundWindow({ s, note }) {
  const { form, bind } = useForm({ amount: String(note.balance) });
  const save = async () => {
    await post(`/credit-notes/${note.id}/refund`, { amount: num(form.amount) });
    s.done(`Refund recorded against ${note.cn_no}.`);
  };
  return (
    <FormModal id="rf-form" title={`Refund ${note.cn_no}`} submit="Record refund" toastErrors onSave={save} onClose={s.close}>
      <CreditLeft note={note} />
      <Field label="Refund amount (₹)"><input type="number" id="rf-amt" min="0" step="0.01" {...bind('amount')} /></Field>
    </FormModal>
  );
}

// ---------- The tax invoice ----------

export function InvoiceWindow({ s, id }) {
  const [busy, send] = useSend(s.done);
  const { data: inv, error } = useApi(`/invoices/${id}`);
  if (error) return <Modal title="Invoice" onClose={s.close}><p className="form-error">{error.message}</p></Modal>;
  if (!inv) return null;
  return (
    <Modal title={inv.invoice_no} wide onClose={s.close}>
      <div className="invoice-toolbar">
        <Status kind="invoice" status={inv.display_status} />
        <div className="row-actions">
          {inv.status === 'Draft' && <button type="button" className="btn btn-primary btn-sm" id="iv-issue" disabled={busy} onClick={() => send(`/invoices/${inv.id}/issue`, {}, issuedText(inv))}>Issue invoice</button>}
          {isOpenInvoice(inv) && <button type="button" className="btn btn-primary btn-sm" id="iv-pay" onClick={() => s.open(<PaymentWindow s={s} invoice={inv} />)}>Record payment</button>}
          {inv.status !== 'Draft' && inv.returnable.some((r) => r.returnable > 0) && <button type="button" className="btn btn-outline btn-sm" id="iv-return" onClick={() => s.open(<SalesReturnWindow s={s} invoiceId={inv.id} />)}>Sales return</button>}
          {inv.status === 'Draft' && <button type="button" className="btn btn-outline btn-sm" id="iv-address" onClick={() => s.open(<AddressWindow s={s} kind="invoices" doc={inv} />)}>Edit bill to / ship to</button>}
          <button type="button" className="btn btn-outline btn-sm" id="iv-print" onClick={() => window.print()}>Print / Save PDF</button>
        </div>
      </div>
      <InvoiceSheet inv={inv} />
    </Modal>
  );
}

const MetaRow = ({ label, children }) => (children ? <tr><td>{label}</td><td>{children}</td></tr> : null);
const CostRow = ({ label, total, children }) => <div className={`cost-row ${total ? 'total' : ''}`}><span>{label}</span><span>{children}</span></div>;

const Party = ({ label, block }) => (
  <div>
    <div className="kpi-label">{label}</div>
    <strong>{block.name}</strong>
    <p>{[block.address, [block.city, block.state].filter(Boolean).join(', '), `GSTIN: ${block.gstin || 'Unregistered'}`].filter(Boolean).join('\n')}</p>
  </div>
);

function InvoiceSheet({ inv }) {
  const intra = taxStateOf(inv) === COMPANY_STATE;
  return (
    <div className="invoice-sheet print-area">
      {inv.status === 'Draft' && <div className="draft-stamp">DRAFT</div>}
      <div className="inv-head">
        <div>
          <div className="brand-mark sm">PC</div>
          <h3>{COMPANY.name}</h3>
          <p>{COMPANY.address}{COMPANY.gstin && <><br />GSTIN: {COMPANY.gstin}</>}</p>
        </div>
        <div className="inv-title">
          <h2>TAX INVOICE</h2>
          <table className="inv-meta">
            <tbody>
              <MetaRow label="Invoice no."><strong>{inv.invoice_no}</strong></MetaRow>
              <MetaRow label="Invoice date">{formatDate(inv.invoice_date)}</MetaRow>
              <MetaRow label="Due date">{formatDate(inv.due_date)}</MetaRow>
              <MetaRow label="Sales order">{inv.so_no}</MetaRow>
              <MetaRow label="Delivery challan">{inv.dc_no}</MetaRow>
              <MetaRow label="Vehicle no.">{inv.vehicle_no}</MetaRow>
            </tbody>
          </table>
        </div>
      </div>
      <div className="inv-parties">
        <Party label="Bill to" block={inv.bill_to} />
        <Party label="Ship to" block={inv.ship_to} />
        <div>
          <div className="kpi-label">Place of supply</div>
          <strong>{inv.bill_to.state}</strong>
          <p>{intra ? 'Intra-state supply: CGST + SGST' : 'Inter-state supply: IGST'}</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="inv-items">
          <thead><tr><th>#</th><th>Item &amp; description</th><th>HSN</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {inv.items.map((it, i) => (
              <tr key={it.id}><td>{i + 1}</td><td>{it.description}</td><td>{it.hsn}</td><td className="num">{exactQty(it.qty, it.unit)}</td><td className="num">{formatMoney(it.rate)}</td><td className="num">{formatMoney(it.amount)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inv-bottom">
        <div className="inv-words">
          <div className="kpi-label">Total in words</div>
          <p>{amountInWords(inv.total)}</p>
          {inv.notes && <><div className="kpi-label">Notes</div><p>{inv.notes}</p></>}
        </div>
        <div className="inv-totals">
          <CostRow label="Sub total">{formatMoney(inv.subtotal)}</CostRow>
          {intra ? <><CostRow label="CGST 9%">{formatMoney(inv.cgst)}</CostRow><CostRow label="SGST 9%">{formatMoney(inv.sgst)}</CostRow></> : <CostRow label="IGST 18%">{formatMoney(inv.igst)}</CostRow>}
          <CostRow label="Total" total>{formatMoney(inv.total)}</CostRow>
          {inv.amount_paid > 0 && <CostRow label="Payments received">(−) {formatMoney(inv.amount_paid)}</CostRow>}
          {inv.status !== 'Draft' && <CostRow label="Balance due" total>{formatMoney(inv.balance)}</CostRow>}
          {inv.credit_notes.length > 0 && <p className="page-subtitle" style={{ marginTop: 6 }}>Credit notes: {inv.credit_notes.map((c) => `${c.cn_no} (${formatMoney(c.total)})`).join(', ')}</p>}
        </div>
      </div>
      {inv.payments.length > 0 && (
        <div className="inv-payments">
          <div className="kpi-label">Payment history</div>
          {inv.payments.map((p) => <CostRow key={p.id} label={[formatDate(p.payment_date), p.mode, p.reference].filter(Boolean).join(' · ')}>{formatMoney(p.amount)}</CostRow>)}
        </div>
      )}
      <p className="inv-foot">This is a computer-generated invoice.</p>
    </div>
  );
}
