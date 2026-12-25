// The end-of-day report for the manager: one day on one page, to read, print or save as a PDF.
import { useNavigate, useSearchParams } from 'react-router';
import { addDays } from '../../../shared/plant.js';
import { url, useApi } from '../api.js';
import { exactQty, formatDate, formatMoney, formatMt, formatNum, lineName, litres, plural } from '../format.js';
import { EmptyRow, Loaded, PageHeader, percentOf } from '../ui.jsx';

export default function DailyReport() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const q = useApi(url('/daily-report', { date: params.get('date') }));
  const show = (date) => { if (date) navigate(`/report?date=${date}`); };
  return (
    <>
      <PageHeader title="Daily Report" subtitle="Everything that happened at the plant on one day.">
        {q.data && (
          <>
            <button type="button" className="btn btn-outline btn-sm" id="rep-before" onClick={() => show(addDays(q.data.date, -1))}>← Day before</button>
            <input type="date" id="rep-date" aria-label="Report date" max={q.data.today} value={q.data.date} onChange={(e) => show(e.target.value)} />
            <button type="button" className="btn btn-outline btn-sm" id="rep-after" disabled={q.data.date >= q.data.today} onClick={() => show(addDays(q.data.date, 1))}>Next day →</button>
            <button type="button" className="btn btn-primary btn-sm" id="rep-print" onClick={() => window.print()}>Print / Save PDF</button>
          </>
        )}
      </PageHeader>
      <Loaded q={q}>{(r) => <Sheet r={r} />}</Loaded>
    </>
  );
}

const Figure = ({ label, value, note }) => <div><div className="kpi-label">{label}</div><strong>{value}</strong><div className="kpi-meta">{note}</div></div>;

/** heads: '#Qty' is a column of numbers. */
function Section({ title, note, heads, rows, empty }) {
  return (
    <section className="report-section">
      <h3>{title}{note && <span className="page-subtitle"> {note}</span>}</h3>
      <div className="table-wrap">
        <table className="mini-table">
          <thead><tr>{heads.map((h) => <th key={h} className={h.startsWith('#') ? 'num' : ''}>{h.replace('#', '')}</th>)}</tr></thead>
          <tbody>{rows.length ? rows : <EmptyRow span={heads.length}>{empty}</EmptyRow>}</tbody>
        </table>
      </div>
    </section>
  );
}

function Sheet({ r }) {
  const { produced, qc, diesel } = r;
  const stamp = `${formatDate(r.madeAt)}, ${r.madeAt.slice(11, 16)}`;
  return (
    <div className="card report-sheet print-area">
      <div className="report-head">
        <div>
          <h2>Daily Report · {formatDate(r.date)}</h2>
          <p className="page-subtitle">PetroChem Specialities &amp; Bitumens Pvt. Ltd. · Plant 1</p>
        </div>
        <p className="page-subtitle">Made {stamp}{r.date === r.today && ' · the day is not over yet'}</p>
      </div>

      <div className="report-figures">
        <Figure label="Produced, QC passed" value={`${formatNum(produced.passed, 2)} MT`} note={`${formatNum(produced.waiting, 2)} MT under QC · ${formatNum(produced.failed, 2)} MT failed`} />
        <Figure label="Dispatched" value={`${formatNum(r.dispatchedMt, 2)} MT`} note={plural(r.trucks.length, 'truck')} />
        <Figure label="Invoiced" value={formatMoney(r.invoiced)} note={`${plural(r.invoices.length, 'invoice')}, incl. GST`} />
        <Figure label="Money received" value={formatMoney(r.received)} note={plural(r.payments.length, 'payment')} />
        <Figure label="Diesel used" value={litres(diesel.used)} note={`Closing stock ${litres(diesel.closing)}`} />
        <Figure label="QC decisions" value={qc.approved + qc.rejected} note={`${qc.approved} approved · ${qc.rejected} rejected`} />
      </div>

      <Section
        title="Production" note={produced.bitumen > 0 && `${formatNum(produced.bitumen, 2)} MT of bitumen used`} heads={['Batch', 'Line · Grade', 'Operator', '#Bitumen', '#Output', '#Yield', 'Status']} empty="No batches."
        rows={r.batches.map((b) => (
          <tr key={b.id}><td>{b.batch_no}</td><td>{lineName(b.line)} · {b.grade}</td><td>{b.operator_name || '—'}</td><td className="num">{formatMt(b.bitumen_qty_mt)} MT</td><td className="num">{formatMt(b.finished_qty_mt)} MT</td><td className="num">{formatNum(b.yield_pct, 1)}%</td><td>{b.status}</td></tr>
        ))}
      />
      <Section
        title="Material received" heads={['Receipt', 'Material', 'Supplier', 'Vehicle', '#Quantity', 'QC']} empty="No material received."
        rows={r.receipts.map((g) => <tr key={g.id}><td>{g.grn_no}</td><td>{g.material}</td><td>{g.supplier_name || '—'}</td><td>{g.vehicle_no || '—'}</td><td className="num">{exactQty(g.qty, g.unit)}</td><td>{g.qc_result}</td></tr>)}
      />
      <Section
        title="Trucks sent out" heads={['Vehicle', 'Challan', 'Customer', 'Goods', '#Billed', '#Balance', 'Status']} empty="No trucks sent out."
        rows={r.trucks.map((t) => (
          <tr key={t.key}><td>{t.vehicle_no || '—'}</td><td className="nowrap">{t.dc_no || '—'}</td><td>{t.customer_name}</td><td>{t.grades} · {formatMt(t.qty_mt)} MT</td><td className="num">{formatMoney(t.billed)}</td><td className="num">{formatMoney(t.balance)}</td><td>{t.status}</td></tr>
        ))}
      />
      <Section
        title="Invoices" heads={['Invoice', 'Customer', '#Total']} empty="No invoices."
        rows={r.invoices.map((i) => <tr key={i.id}><td>{i.invoice_no}</td><td>{i.customer_name}</td><td className="num">{formatMoney(i.total)}</td></tr>)}
      />
      <Section
        title="Payments received" note={`${formatMoney(r.receivables)} still to collect now, ${formatMoney(r.overdue)} of it overdue`} heads={['Customer', 'Invoice', 'Mode', 'Reference', '#Amount']} empty="No payments."
        rows={r.payments.map((p) => <tr key={p.id}><td>{p.customer_name}</td><td>{p.invoice_no}</td><td>{p.mode}</td><td>{p.reference || '—'}</td><td className="num">{formatMoney(p.amount)}</td></tr>)}
      />
      <Section
        title="Diesel" note={`Opening ${litres(diesel.opening)} · received ${litres(diesel.received)} · used ${litres(diesel.used)} · closing ${litres(diesel.closing)}`} heads={['Entry', 'Used for / supplier', 'Entered by', '#Litres']} empty="No diesel entries."
        rows={diesel.entries.map((e) => <tr key={e.id}><td>{e.kind}</td><td>{e.details}</td><td>{e.entered_by || '—'}</td><td className="num">{litres(e.litres)}</td></tr>)}
      />
      <Section
        title="Tanks" note={`as they are now, ${stamp}`} heads={['Tank', '#Level', '#Capacity', '#Full']} empty="No tanks."
        rows={r.tanks.map((t) => <tr key={t.id}><td>{t.name}</td><td className="num">{formatMt(t.current_mt)} MT</td><td className="num">{formatNum(t.capacity_mt, 0)} MT</td><td className="num">{percentOf(t)}%</td></tr>)}
      />
    </div>
  );
}
