// The widget library for custom dashboards. render(d, openBatch) gets the data of GET /api/widgets.
// Render functions must not use hooks: a fault in one shows a message in that widget only.
import { formatDate, formatINR, formatLakhs, formatNum, lineName, litres, today } from '../format.js';
import { Badge, percentOf } from '../ui.jsx';
import { BatchStatus, ProductionTrend, TankLevels, bitumenStock, daysOfCover, dieselNote, isLow, runningDraft, sumOutput } from './plantParts.jsx';

const kpi = (label, value, meta, tone = '') => (
  <>
    <div className="kpi-label">{label}</div>
    <div className={`kpi-value ${tone}`}>{value}</div>
    <div className="kpi-meta">{meta}</div>
  </>
);

function bars(items, empty) {
  if (!items.some((i) => i.value)) return <p className="page-subtitle">{empty}</p>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="hbars">
      {items.map((i) => (
        <div key={i.label} className="hbar-row" title={`${i.label}: ${formatLakhs(i.value)}`}>
          <span className="hbar-label">{i.label}</span>
          <span className="hbar-track"><span className="hbar-fill" style={{ width: `${Math.max(i.value > 0 ? 1.5 : 0, (i.value / max) * 100).toFixed(1)}%` }} /></span>
          <span className="hbar-val">{formatLakhs(i.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** heads: '#Qty' is a column of numbers. */
const table = (heads, rows, empty) => (
  <div className="table-wrap">
    <table className="mini-table">
      <thead><tr>{heads.map((h) => <th key={h} className={h.startsWith('#') ? 'num' : ''}>{h.replace('#', '')}</th>)}</tr></thead>
      <tbody>{rows.length ? rows : <tr><td colSpan={heads.length} className="empty-cell">{empty}</td></tr>}</tbody>
    </table>
  </div>
);

const title = (text, note) => <h3 className="card-title">{text}{note && <> <span className="page-subtitle">{note}</span></>}</h3>;

const isLate = (po) => Boolean(po.expected_date) && po.expected_date < today();

function findAlerts(d) {
  const alerts = d.tanks.filter(isLow).map((t) => ({ type: 'danger', title: 'Low stock', desc: `${t.name} at ${percentOf(t)}% (reorder at ${t.reorder_pct}%)` }));
  if (d.qc.total) alerts.push({ type: 'warning', title: 'Awaiting QC', desc: `${d.qc.purchase} goods receipts and ${d.qc.production} batches not yet added to inventory` });
  d.qcFails.forEach((b) => alerts.push({ type: 'danger', title: 'QC fail', desc: `Batch ${b.batch_no} (${b.grade}) rejected by QC, yield ${formatNum(b.yield_pct, 1)}%` }));
  if (d.sales.overdueCount) alerts.push({ type: 'warning', title: 'Overdue invoices', desc: `${d.sales.overdueCount} invoices, ${formatLakhs(d.sales.overdueAmount)} past due` });
  const late = d.purchases.openPos.filter(isLate);
  if (late.length) alerts.push({ type: 'warning', title: 'Late deliveries', desc: `${late.length} purchase orders past expected date` });
  return alerts;
}

export const WIDGETS = {
  'kpi-bitumen': {
    title: 'Bitumen in stock', category: 'Inventory', size: 1, desc: 'Total bitumen across tanks and days of cover.',
    render: (d) => kpi('Bitumen in stock', `${formatNum(bitumenStock(d.tanks), 1)} MT`, `≈ ${daysOfCover(d)} days of production`)
  },
  'kpi-diesel': {
    title: 'Diesel in stock', category: 'Inventory', size: 1, desc: 'Litres in stock, used today and days left.',
    render: (d) => kpi('Diesel in stock', litres(d.diesel.stock), dieselNote(d.diesel))
  },
  'kpi-produced': {
    title: 'Produced today', category: 'Production', size: 1, desc: 'Emulsion and PMB output from today’s batches.',
    render(d) {
      // Only output QC has passed counts as produced; batches still under QC are listed separately.
      const done = d.todayBatches.filter((b) => b.status === 'Done');
      const waiting = d.todayBatches.filter((b) => b.status === 'Under QC');
      const output = (line) => formatNum(sumOutput(done.filter((b) => b.line === line)), 1);
      return kpi('Produced today (Emulsion / PMB)', `${output('Line 1')} / ${output('Line 2')} MT`,
        `${done.length} batches QC passed${waiting.length ? ` · ${formatNum(sumOutput(waiting), 1)} MT awaiting QC` : ''}`);
    }
  },
  'kpi-dispatched': {
    title: 'Dispatched today', category: 'Sales', size: 1, desc: 'Quantity that left the plant today, with or without a challan.',
    render: (d) => kpi('Dispatched today', `${formatNum(d.sales.dispatchedTodayMt, 1)} MT`, `${d.sales.dispatchedTodayTrucks} loads out of the plant`)
  },
  'kpi-receivables': {
    title: 'Total receivables', category: 'Sales', size: 1, desc: 'Unpaid balance across issued invoices.',
    render: (d) => kpi('Total receivables', formatLakhs(d.sales.receivables), `${d.sales.overdueCount} overdue`)
  },
  'kpi-overdue': {
    title: 'Overdue amount', category: 'Sales', size: 1, desc: 'Balance on invoices past their due date.',
    render: (d) => kpi('Overdue amount', formatLakhs(d.sales.overdueAmount), `${d.sales.overdueCount} invoices past due`, d.sales.overdueCount ? 'text-danger' : '')
  },
  'kpi-month-sales': {
    title: 'Sales this month', category: 'Sales', size: 1, desc: 'Invoiced value (before GST) since the 1st.',
    render: (d) => kpi('Sales this month', formatLakhs(d.sales.monthSales), `${d.sales.monthInvoiceCount} invoices · before GST`)
  },
  'kpi-open-orders': {
    title: 'Orders to invoice', category: 'Sales', size: 1, desc: 'Confirmed sales orders not yet invoiced.',
    render: (d) => kpi('Orders to invoice', d.sales.openOrders.length, `${formatLakhs(d.sales.openOrders.reduce((s, o) => s + o.to_invoice, 0))} incl. GST still to bill`)
  },
  'kpi-open-pos': {
    title: 'Open PO count & value', category: 'Purchases', size: 1, desc: 'Value on order and deliveries due this week.',
    render: (d) => kpi('Open purchase orders', d.purchases.openPos.length, `${formatLakhs(d.purchases.openPoValue)} on order · ${d.purchases.dueThisWeek} due in 7 days`)
  },
  'line-status': {
    title: 'Production lines', category: 'Production', size: 2, desc: 'Latest batch, output and yield per line.',
    render: (d) => (
      <>
        {title('Production lines · today')}
        {['Line 1', 'Line 2'].map((line) => {
          const list = d.todayBatches.filter((b) => b.line === line);
          const running = runningDraft(d.drafts, line);
          const latest = running || list[0] || d.batches.find((b) => b.line === line);
          // Output and yield wait for QC: batches still under QC are not counted yet.
          const withYield = list.filter((b) => b.yield_pct > 0 && b.status !== 'Under QC');
          const avgYield = withYield.length ? withYield.reduce((s, b) => s + b.yield_pct, 0) / withYield.length : 0;
          return (
            <div key={line} className="mini-line">
              <div><strong>{line} · {lineName(line)}</strong> <Badge tone={running ? 'success' : 'neutral'}>{running ? 'Running' : 'Idle'}</Badge></div>
              <div className="mini-line-stats">
                <span>Latest <strong>{latest ? `${latest.batch_no.slice(-6)} · ${latest.grade || 'grade not set'}` : '—'}</strong></span>
                <span>Output <strong>{formatNum(sumOutput(list.filter((b) => b.status === 'Done')), 1)} MT</strong></span>
                <span>Yield <strong>{formatNum(avgYield, 1)}%</strong></span>
              </div>
            </div>
          );
        })}
      </>
    )
  },
  'chart-production': {
    title: 'Production & consumption trend', category: 'Production', size: 2, desc: '30-day production vs bitumen consumed.',
    render: (d) => <>{title('Production & consumption – last 30 days')}<ProductionTrend metrics={d.metrics} /></>
  },
  'list-inventory': {
    title: 'Tank levels', category: 'Inventory', size: 1, desc: 'Fill level of every raw and finished tank.',
    render: (d) => <>{title('Tank levels')}<TankLevels tanks={d.tanks} /></>
  },
  'list-alerts': {
    title: 'Alerts', category: 'Inventory', size: 1, desc: 'Low stock, QC fails, overdue invoices, late POs.',
    render(d) {
      const alerts = findAlerts(d);
      return (
        <>
          <h3 className="card-title">Alerts <span className="badge badge-warning">{alerts.length}</span></h3>
          {alerts.map((a) => <div key={a.desc} className={`alert-item ${a.type}`}><strong>{a.title}</strong><span>{a.desc}</span></div>)}
          {!alerts.length && <p className="page-subtitle">Nothing needs attention.</p>}
        </>
      );
    }
  },
  'chart-sales-product': {
    title: 'Sales by product', category: 'Sales', size: 2, desc: 'Invoiced value per grade, last 30 days.',
    render: (d) => <>{title('Sales by product · last 30 days', 'before GST')}{bars(d.sales.byProduct, 'No invoices in the last 30 days.')}</>
  },
  'chart-aging': {
    title: 'Receivables aging', category: 'Sales', size: 2, desc: 'Unpaid balances by days past due.',
    render: (d) => <>{title('Receivables aging', 'days past due')}{bars(d.sales.aging, 'No unpaid invoices.')}</>
  },
  'chart-spend': {
    title: 'Purchase spend by material', category: 'Purchases', size: 2, desc: 'Landed value of accepted receipts, last 30 days.',
    render: (d) => <>{title('Purchase spend by material · last 30 days')}{bars(d.purchases.spendByMaterial, 'No accepted receipts in the last 30 days.')}</>
  },
  'table-invoices': {
    title: 'Recent invoices', category: 'Sales', size: 2, desc: 'Latest invoices with balance and status.',
    render: (d) => (
      <>
        {title('Recent invoices')}
        {table(['Invoice', 'Customer', '#Balance', 'Status'], d.sales.recentInvoices.map((i) => (
          <tr key={i.id}>
            <td>{i.invoice_no.slice(-6)}</td>
            <td>{i.customer_name}</td>
            <td className="num">{i.status === 'Draft' ? '—' : formatINR(i.balance)}</td>
            <td><Badge tone={{ Overdue: 'danger', Paid: 'success' }[i.display_status]}>{i.display_status}</Badge></td>
          </tr>
        )), 'No invoices yet.')}
      </>
    )
  },
  'table-customers': {
    title: 'Top customers by outstanding', category: 'Sales', size: 2, desc: 'Who owes the most right now.',
    render: (d) => (
      <>
        {title('Top customers by outstanding')}
        {table(['Customer', 'State', '#Outstanding'], d.sales.topCustomers.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.state}</td><td className="num">{formatINR(c.outstanding)}</td></tr>), 'No outstanding balances.')}
      </>
    )
  },
  'table-open-pos': {
    title: 'Open purchase orders', category: 'Purchases', size: 2, desc: 'POs still waiting for delivery.',
    render: (d) => (
      <>
        {title('Open purchase orders')}
        {table(['PO', 'Supplier', 'Items', 'Expected'], d.purchases.openPos.map((po) => (
          <tr key={po.id}>
            <td>{po.po_no.slice(-6)}</td>
            <td>{po.supplier_code || po.supplier_name}</td>
            <td>{po.items.filter((it) => it.pending_qty > 0).map((it) => `${it.material} ${formatNum(it.pending_qty, it.unit === 'MT' ? 1 : 0)} ${it.unit}`).join(', ')}</td>
            <td className={isLate(po) ? 'text-danger' : ''}>{formatDate(po.expected_date)}</td>
          </tr>
        )), 'No open purchase orders.')}
      </>
    )
  },
  'table-grns': {
    title: 'Recent goods receipts', category: 'Purchases', size: 2, desc: 'Latest GRNs with QC result.',
    render: (d) => (
      <>
        {title('Recent goods receipts')}
        {table(['GRN', 'Material', '#Qty', 'QC'], d.purchases.recentReceipts.map((g) => (
          <tr key={g.id}>
            <td>{g.grn_no.slice(-6)}</td>
            <td>{g.material}</td>
            <td className="num">{formatNum(g.net_mt, 1)} MT</td>
            <td>{g.status === 'Draft' ? <Badge>Draft</Badge> : <Badge tone={{ Accepted: 'success', Hold: 'warning', 'Under QC': 'warning' }[g.qc_result] || 'danger'}>{g.qc_result}</Badge>}</td>
          </tr>
        )), 'No receipts yet.')}
      </>
    )
  },
  'table-batches': {
    title: 'Batch tracking', category: 'Production', size: 4, desc: 'Recent batches with yield and cost per MT.',
    render: (d, openBatch) => (
      <>
        {title('Batch tracking')}
        {table(['Batch', 'Line · Grade', '#Output', '#Yield', '#₹ / MT', 'Status'], d.batches.slice(0, 8).map((b) => (
          <tr key={b.id} className="clickable-row" data-batch-id={b.id} onClick={() => openBatch(b.id)}>
            <td>{b.batch_no}</td>
            <td>{lineName(b.line)} · {b.grade}</td>
            <td className="num">{formatNum(b.finished_qty_mt, 2)} MT</td>
            <td className="num">{formatNum(b.yield_pct, 1)}%</td>
            <td className="num">{formatINR(b.cost_per_mt)}</td>
            <td><BatchStatus status={b.status} /></td>
          </tr>
        )), 'No batches yet.')}
      </>
    )
  }
};
