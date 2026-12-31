// The list behind each sales tab. s: see Sales.jsx (the data in s.ctx, and open / close / done).
import { useNavigate } from 'react-router';
import { addDays } from '../../../shared/plant.js';
import { formatDate, formatINR, formatLakhs, formatNum } from '../format.js';
import { Badge, Kpi, toast } from '../ui.jsx';
import { Items, List, RowButton, Status, filterFrom, isOpenInvoice, issuedText, monthStart, qtyOf, shipsElsewhere, sum, useSend } from './salesParts.jsx';
import { AddressWindow, ApplyCreditWindow, CustomerWindow, DispatchWindow, InvoiceWindow, PaymentWindow, RefundWindow, creditProblem } from './salesWindows.jsx';

const same = (...labels) => labels.map((l) => [l, l]);
const shipPlace = (doc) => [doc.ship_to.name, doc.ship_to.city].filter(Boolean).join(', ');
const Sub = ({ children }) => <div className="page-subtitle">{children}</div>;

// ---------- Customers ----------

const CUSTOMER_VIEWS = [['all', 'All Customers'], ['due', 'Customers with balance due'], ['overdue', 'Customers with overdue invoices']];

export function Customers({ s, params }) {
  const { ctx, open, done } = s;
  const navigate = useNavigate();
  const view = filterFrom(params, CUSTOMER_VIEWS);
  const overdue = new Set(ctx.invoices.filter((i) => i.display_status === 'Overdue').map((i) => i.customer_id));
  const list = ctx.customers.filter((c) => view === 'all' || (view === 'due' ? c.outstanding > 0 : overdue.has(c.id)));
  return (
    <div className="card">
      <div className="list-toolbar">
        <label className="view-select">
          <span className="sr-only">Customer view</span>
          <select id="cust-view" value={view} onChange={(e) => navigate(`/sales/customers?filter=${e.target.value}`)}>{CUSTOMER_VIEWS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        </label>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>GSTIN</th><th>Location</th><th>Tax type</th><th>Payment terms</th><th className="num">Invoices</th><th className="num">Outstanding</th><th /></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong>{c.phone && <Sub>{c.phone}</Sub>}</td>
                <td><code>{c.gstin || '—'}</code></td>
                <td>{[c.city, c.state].filter(Boolean).join(', ')}{shipsElsewhere(c) && <Sub>Ships to {shipPlace(c)}</Sub>}</td>
                <td>{c.state === ctx.companyState ? 'CGST + SGST' : 'IGST'}</td>
                <td>{c.terms_days ? `Net ${c.terms_days}` : 'Due on receipt'}</td>
                <td className="num">{c.invoiceCount}</td>
                <td className="num">{c.outstanding > 0 ? <strong>{formatINR(c.outstanding)}</strong> : '—'}</td>
                <td className="row-actions"><RowButton onClick={() => open(<CustomerWindow s={s} customer={c} onSaved={() => done('Customer saved.')} />)}>Edit</RowButton></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={8} className="empty-cell">No customers in this view.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Delivery challans ----------

const CHALLAN_FILTERS = [['all', 'All'], ...same('Draft', 'Dispatched', 'Delivered', 'Invoiced', 'Cancelled')];

export function Challans({ s, params }) {
  const navigate = useNavigate();
  const { ctx, open, done } = s;
  const [busy, send] = useSend(done);
  const { challans, summary } = ctx;
  const filter = filterFrom(params, CHALLAN_FILTERS);
  const inDraft = (d) => d.invoice_status === 'Draft'; // a draft bills nothing yet
  const toInvoice = challans.filter((d) => ['Dispatched', 'Delivered'].includes(d.status) || (d.status === 'Invoiced' && inDraft(d)));
  const count = (status) => challans.filter((d) => d.status === status).length;

  const row = (d) => {
    const set = (status, word) => send(`/challans/${d.id}/status`, { status }, `${d.dc_no} ${word}.`);
    return (
      <tr key={d.id}>
        <td><strong>{d.dc_no}</strong>{d.so_no && <Sub>{d.so_no}</Sub>}</td>
        <td>{formatDate(d.dc_date)}</td>
        <td>{d.customer_name}{shipsElsewhere(d) && <Sub>Ship to {shipPlace(d)}</Sub>}</td>
        <td>{d.vehicle_no || '—'}{d.driver && <Sub>{d.driver}</Sub>}</td>
        <td><Items items={d.items} /></td>
        <td className="num">{formatINR(d.total)}</td>
        <td><Status status={d.status} />{d.invoice_no && <Sub>→ {d.invoice_no}{inDraft(d) && ', still a draft'}</Sub>}</td>
        <td className="row-actions">
          {d.status === 'Draft' && <RowButton tone="primary" disabled={busy} onClick={() => (d.vehicle_no ? set('Dispatched', 'dispatched (stock deducted)') : open(<DispatchWindow s={s} challan={d} />))}>Dispatch</RowButton>}
          {d.status === 'Dispatched' && <RowButton disabled={busy} onClick={() => set('Delivered', 'marked delivered')}>Mark delivered</RowButton>}
          {['Dispatched', 'Delivered'].includes(d.status) && <RowButton tone="primary" onClick={() => navigate(`/sales/invoices/new?dc=${d.id}`)}>Convert to invoice</RowButton>}
          {['Draft', 'Dispatched', 'Delivered'].includes(d.status) && <RowButton tone="ghost" onClick={() => open(<AddressWindow s={s} kind="challans" doc={d} />)}>Edit addresses</RowButton>}
          {d.status === 'Draft' && <RowButton tone="ghost" disabled={busy} onClick={() => set('Cancelled', 'cancelled')}>Cancel</RowButton>}
        </td>
      </tr>
    );
  };

  return (
    <>
      <div className="grid-4">
        <Kpi label="Dispatched, not invoiced" value={toInvoice.length} meta={`${formatNum(qtyOf(toInvoice), 1)} MT · ${formatLakhs(sum(toInvoice, (d) => d.total))} before tax`} />
        <Kpi label="In transit" value={count('Dispatched')} meta="not yet confirmed delivered" />
        <Kpi label="Dispatched today" value={`${formatNum(summary.dispatchedTodayMt, 1)} MT`} meta={`${summary.dispatchedTodayTrucks} loads, with or without a challan`} />
        <Kpi label="Draft challans" value={count('Draft')} meta="waiting for loading" />
      </div>
      <List
        tab="challans" filters={CHALLAN_FILTERS} filter={filter} heads={['Challan no.', 'Date', 'Customer', 'Vehicle · driver', 'Items', '#Value', 'Status', '']}
        rows={challans.filter((d) => filter === 'all' || d.status === filter).map(row)} empty="No delivery challans match this filter."
      />
    </>
  );
}

// ---------- Trucks ----------

const TRUCK_FILTERS = [['all', 'All'], ['Not billed', 'Not billed'], ['due', 'Balance due'], ['Paid', 'Paid']];

/** Every truck that left, with its challan, its invoices and what is still to be paid. */
export function Trucks({ s, params }) {
  const navigate = useNavigate();
  const { ctx, open } = s;
  const { trucks } = ctx;
  const filter = filterFrom(params, TRUCK_FILTERS);
  const due = trucks.filter((t) => t.balance > 0);
  const unbilled = trucks.filter((t) => t.status === 'Not billed');
  const today = trucks.filter((t) => t.date === ctx.today && (t.dc_id || t.qty_mt > 0));
  const month = trucks.filter((t) => t.date >= monthStart(ctx.today));

  const row = (t) => {
    const toPay = t.invoices.map((i) => ctx.invoices.find((x) => x.id === i.id)).find(isOpenInvoice);
    const goodsBilled = t.invoices.some((i) => ctx.invoices.find((x) => x.id === i.id).dc_id);
    return (
      <tr key={t.key}>
        <td className="nowrap"><strong>{t.vehicle_no || '—'}</strong>{t.driver && <Sub>{t.driver}</Sub>}</td>
        <td className="nowrap">{t.dc_no || 'No challan'}<Sub>{formatDate(t.date)}</Sub></td>
        <td>{t.customer_name}{t.qty_mt > 0 && <Sub>{t.grades} · {formatNum(t.qty_mt, 2)} MT</Sub>}</td>
        <td className="nowrap">
          {t.invoices.map((i) => <div key={i.id}><button type="button" className="link-btn" onClick={() => open(<InvoiceWindow s={s} id={i.id} />)}>{i.invoice_no}</button>{i.status === 'Draft' && ' (draft)'}</div>)}
          {!t.invoices.length && '—'}
        </td>
        <td className="num">{formatINR(t.billed)}</td>
        <td className="num">{formatINR(t.paid)}</td>
        <td className="num"><strong>{formatINR(t.balance)}</strong></td>
        <td><Status kind="invoice" status={t.status} /></td>
        <td className="row-actions tight">
          {t.dc_id && !goodsBilled && <RowButton tone="primary" onClick={() => navigate(`/sales/invoices/new?dc=${t.dc_id}`)}>Bill goods</RowButton>}
          {t.dc_id && <RowButton onClick={() => navigate(`/sales/invoices/new?truck=${t.dc_id}`)}>+ Extra bill</RowButton>}
          {toPay && <RowButton onClick={() => open(<PaymentWindow s={s} invoice={toPay} />)}>Payment</RowButton>}
        </td>
      </tr>
    );
  };

  const shows = (t) => filter === 'all' || (filter === 'due' ? t.balance > 0 : t.status === filter);
  return (
    <>
      <div className="grid-4">
        <Kpi label="Trucks today" value={today.length} meta={`${formatNum(sum(today, (t) => t.qty_mt), 1)} MT sent out`} />
        <Kpi label="Not billed" value={unbilled.length} tone={unbilled.length ? 'text-warning' : ''} meta="goods left, no invoice issued" />
        <Kpi label="Balance on trucks" value={formatLakhs(sum(due, (t) => t.balance))} meta={`${due.length} trucks with money due`} />
        <Kpi label="Billed this month" value={formatLakhs(sum(month, (t) => t.billed))} meta={`${month.length} trucks, incl. GST`} />
      </div>
      <List
        tab="trucks" filters={TRUCK_FILTERS} filter={filter} heads={['Vehicle · driver', 'Challan', 'Customer', 'Invoice', '#Billed', '#Paid', '#Balance', 'Status', '']}
        rows={trucks.filter(shows).map(row)} empty="No trucks match this filter."
      >
        <p className="page-subtitle" style={{ marginTop: 10 }}>One line per truck that left on a challan, and per invoice made without one. Amounts include GST. Paid includes credit notes used on the invoice.</p>
      </List>
    </>
  );
}

// ---------- Invoices ----------

const INVOICE_FILTERS = [['all', 'All'], ['open', 'Open'], ...same('Overdue', 'Paid', 'Draft')];

export function Invoices({ s, params }) {
  const { ctx, open, done } = s;
  const [busy, send] = useSend(done);
  const { invoices } = ctx;
  const filter = filterFrom(params, INVOICE_FILTERS);
  const unpaid = invoices.filter(isOpenInvoice);
  const overdue = unpaid.filter((i) => i.display_status === 'Overdue');
  const dueSoon = unpaid.filter((i) => i.display_status !== 'Overdue' && i.due_date <= addDays(ctx.today, 7));
  const thisMonth = invoices.filter((i) => i.status !== 'Draft' && i.invoice_date >= monthStart(ctx.today));

  const row = (i) => (
    <tr key={i.id} className="clickable-row" data-inv-view={i.id} onClick={(e) => { if (!e.target.closest('button')) open(<InvoiceWindow s={s} id={i.id} />); }}>
      <td><strong>{i.invoice_no}</strong>{i.so_no && <Sub>{i.so_no}</Sub>}</td>
      <td>{formatDate(i.invoice_date)}</td>
      <td>{i.customer_name}</td>
      <td className="num">{i.qty_mt > 0 ? `${formatNum(i.qty_mt, 2)} MT` : '—'}</td>
      <td className={i.display_status === 'Overdue' ? 'text-danger' : ''}>{formatDate(i.due_date)}</td>
      <td className="num">{formatINR(i.total)}</td>
      <td className="num">{i.status === 'Draft' ? '—' : formatINR(i.balance)}</td>
      <td><Status kind="invoice" status={i.display_status} /></td>
      <td className="row-actions">
        {i.status === 'Draft' && <RowButton tone="primary" disabled={busy} onClick={() => send(`/invoices/${i.id}/issue`, {}, issuedText(i))}>Issue</RowButton>}
        {isOpenInvoice(i) && <RowButton onClick={() => open(<PaymentWindow s={s} invoice={i} />)}>Record payment</RowButton>}
      </td>
    </tr>
  );

  const shows = (i) => filter === 'all' || (filter === 'open' ? isOpenInvoice(i) : i.display_status === filter);
  return (
    <>
      <div className="grid-4">
        <Kpi label="Total receivables" value={formatLakhs(sum(unpaid, (i) => i.balance))} meta={`${unpaid.length} open invoices`} />
        <Kpi label="Overdue" value={formatLakhs(sum(overdue, (i) => i.balance))} tone={overdue.length ? 'text-danger' : ''} meta={`${overdue.length} past due date`} />
        <Kpi label="Due in next 7 days" value={formatLakhs(sum(dueSoon, (i) => i.balance))} meta={`${dueSoon.length} invoices`} />
        <Kpi label="Invoiced this month" value={formatLakhs(sum(thisMonth, (i) => i.total))} meta="incl. GST" />
      </div>
      <List
        tab="invoices" filters={INVOICE_FILTERS} filter={filter} heads={['Invoice no.', 'Date', 'Customer', '#Qty', 'Due date', '#Total', '#Balance due', 'Status', '']}
        rows={invoices.filter(shows).map(row)} empty="No invoices match this filter."
      />
    </>
  );
}

// ---------- Payments received ----------

export function Payments({ s }) {
  const { ctx, open } = s;
  const month = ctx.payments.filter((p) => p.payment_date >= monthStart(ctx.today));
  const money = month.filter((p) => p.mode !== 'Credit note');
  const credits = month.filter((p) => p.mode === 'Credit note');
  const byMode = {};
  money.forEach((p) => { byMode[p.mode] = (byMode[p.mode] || 0) + p.amount; });
  const topMode = Object.entries(byMode).sort((a, b) => b[1] - a[1])[0];
  return (
    <>
      <div className="grid-4">
        <Kpi label="Received this month" value={formatLakhs(sum(money, (p) => p.amount))} meta={`${money.length} payments`} />
        <Kpi label="Credits applied this month" value={formatLakhs(sum(credits, (p) => p.amount))} meta="from credit notes" />
        <Kpi label="Most used mode" value={topMode ? topMode[0] : '—'} meta={topMode ? `${formatLakhs(topMode[1])} this month` : 'No payments this month'} />
        <Kpi label="Still to collect" value={formatLakhs(sum(ctx.invoices.filter(isOpenInvoice), (i) => i.balance))} meta="across open invoices" />
      </div>
      <List
        heads={['Payment #', 'Date', 'Customer', 'Invoice', 'Mode', 'Reference', '#Amount']} empty="No payments recorded yet."
        rows={ctx.payments.map((p) => (
          <tr key={p.id} className="clickable-row" data-pay-inv={p.invoice_id} onClick={() => open(<InvoiceWindow s={s} id={p.invoice_id} />)}>
            <td><strong>PMT-{String(p.id).padStart(5, '0')}</strong></td>
            <td>{formatDate(p.payment_date)}</td>
            <td>{p.customer_name}</td>
            <td>{p.invoice_no}</td>
            <td>{p.mode === 'Credit note' ? <Badge>Credit applied</Badge> : p.mode}</td>
            <td>{p.reference || '—'}</td>
            <td className="num"><strong>{formatINR(p.amount)}</strong></td>
          </tr>
        ))}
      />
    </>
  );
}

// ---------- Sales returns ----------

export function Returns({ s: { ctx } }) {
  const { returns } = ctx;
  const month = returns.filter((r) => r.return_date >= monthStart(ctx.today));
  const soldMt = sum(ctx.invoices.filter((i) => i.status !== 'Draft'), (i) => i.qty_mt);
  return (
    <>
      <div className="grid-4">
        <Kpi label="Returns this month" value={month.length} meta={`${formatNum(qtyOf(month), 2)} MT returned`} />
        <Kpi label="Credit issued for returns" value={formatLakhs(sum(returns, (r) => r.credit_total || 0))} meta="all time, incl. GST" />
        <Kpi label="Taken back into stock" value={`${formatNum(qtyOf(returns.filter((r) => r.restocked)), 2)} MT`} meta="rest written off at site" />
        <Kpi label="Return rate" value={`${soldMt ? formatNum((qtyOf(returns) / soldMt) * 100, 1) : '0.0'}%`} meta="of invoiced quantity" />
      </div>
      <List
        heads={['Return no.', 'Date', 'Customer', 'Invoice', 'Items returned', 'Reason', 'Stock', 'Credit note', '#Credit']} empty="No sales returns."
        rows={returns.map((r) => (
          <tr key={r.id}>
            <td><strong>{r.sr_no}</strong></td>
            <td>{formatDate(r.return_date)}</td>
            <td>{r.customer_name}</td>
            <td>{r.invoice_no}</td>
            <td><Items items={r.items} /></td>
            <td>{r.reason || '—'}</td>
            <td>{r.restocked ? <Badge tone="success">Restocked</Badge> : <Badge>Not restocked</Badge>}</td>
            <td>{r.cn_no || '—'}</td>
            <td className="num">{formatINR(r.credit_total)}</td>
          </tr>
        ))}
      />
    </>
  );
}

// ---------- Credit notes ----------

const CREDIT_FILTERS = [['all', 'All'], ...same('Open', 'Closed')];

export function Credits({ s, params }) {
  const { ctx, open } = s;
  const notes = ctx.creditNotes;
  const filter = filterFrom(params, CREDIT_FILTERS);
  const unused = notes.filter((n) => n.status === 'Open');
  const apply = (n) => (creditProblem(ctx, n) ? toast(creditProblem(ctx, n)) : open(<ApplyCreditWindow s={s} note={n} />));
  return (
    <>
      <div className="grid-4">
        <Kpi label="Unused credit" value={formatLakhs(sum(unused, (n) => n.balance))} meta={`${unused.length} open credit notes`} />
        <Kpi label="Applied to invoices" value={formatLakhs(sum(notes, (n) => n.applied_amount))} meta="all time" />
        <Kpi label="Refunded" value={formatLakhs(sum(notes, (n) => n.refunded_amount))} meta="paid back to customers" />
        <Kpi label="From sales returns" value={notes.filter((n) => n.sr_id).length} meta={`of ${notes.length} credit notes`} />
      </div>
      <List
        tab="credits" filters={CREDIT_FILTERS} filter={filter} empty="No credit notes match this filter."
        heads={['Credit note', 'Date', 'Customer', 'Reason', 'Ref. invoice', '#Total', '#Balance', 'Status', '']}
        rows={notes.filter((n) => filter === 'all' || n.status === filter).map((n) => (
          <tr key={n.id}>
            <td><strong>{n.cn_no}</strong>{n.sr_no && <Sub>{n.sr_no}</Sub>}</td>
            <td>{formatDate(n.cn_date)}</td>
            <td>{n.customer_name}</td>
            <td>{n.reason || '—'}</td>
            <td>{n.invoice_no || '—'}</td>
            <td className="num">{formatINR(n.total)}</td>
            <td className="num">{formatINR(n.balance)}</td>
            <td><Status status={n.status} /></td>
            <td className="row-actions">
              {n.status === 'Open' && (
                <>
                  <RowButton tone="primary" onClick={() => apply(n)}>Apply to invoice</RowButton>
                  <RowButton tone="ghost" onClick={() => open(<RefundWindow s={s} note={n} />)}>Refund</RowButton>
                </>
              )}
            </td>
          </tr>
        ))}
      />
    </>
  );
}
