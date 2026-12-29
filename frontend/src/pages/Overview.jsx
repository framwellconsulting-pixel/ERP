// The overview dashboard, and the way to the custom dashboards.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { post, useAction, useApi } from '../api.js';
import { LINES, lineName } from '../../../shared/plant.js';
import { clockTime, formatINR, formatLakhs, formatMt, formatNum, plural } from '../format.js';
import { canOpen, isManager, seesCosts, useSession } from '../session.js';
import { Kpi, Loaded, PageHeader, toast } from '../ui.jsx';
import CustomDashboard from './CustomDashboard.jsx';
import DashboardTabs from './DashboardTabs.jsx';
import { BatchModal, BatchStatus, ProductionTrend, TankLevels, bitumenStock, daysOfCover, isLow, lowText, runningDraft, sumOutput } from './plantParts.jsx';

export default function Overview() {
  const { user } = useSession();
  // Custom dashboards are shared and can hold sales and cost widgets, so only the Manager and the Owner have them.
  return isManager(user) ? <ManagerOverview /> : <PlantOverview />;
}

// Opens the dashboard in the address, else the one last looked at, else the one that opens first.
function ManagerOverview() {
  const { memory } = useSession();
  const [params] = useSearchParams();
  const q = useApi('/dashboards');
  return (
    <Loaded q={q}>
      {(dashboards) => {
        const asked = params.get('d') ?? memory.dashboard;
        const chosen = asked ? dashboards.find((d) => String(d.id) === asked) : dashboards.find((d) => d.is_default);
        memory.dashboard = chosen ? String(chosen.id) : 'overview';
        return chosen
          ? <CustomDashboard key={chosen.id} dash={chosen} dashboards={dashboards} />
          : <PlantOverview dashboards={dashboards} />;
      }}
    </Loaded>
  );
}

const RANGES = [['today', 'Today', 1], ['7days', 'Last 7 days', 7], ['30days', 'Last 30 days', 30]];

const passed = (list) => list.filter((b) => b.status === 'Done');
const waiting = (list) => list.filter((b) => b.status === 'Under QC');
const failed = (list) => list.filter((b) => b.status === 'QC fail');
const average = (list, field) => {
  const valid = list.filter((b) => b[field] > 0);
  return valid.length ? valid.reduce((s, b) => s + b[field], 0) / valid.length : 0;
};

function PlantOverview({ dashboards }) {
  const navigate = useNavigate();
  const { user, memory } = useSession();
  const [range, setRange] = useState(memory.range || 'today');
  const [batchId, setBatchId] = useState(null);
  const [busy, run] = useAction();
  const q = useApi(`/overview?range=${range}`, { live: true });
  const costs = seesCosts(user);

  const makeDefault = () => run(async () => {
    await post('/dashboards/default', { id: null });
    toast('Overview now opens first.', 'success');
    navigate('/overview?d=overview');
  });

  return (
    <Loaded q={q}>
      {(data) => {
        const { tanks, filteredBatches, metrics, sales } = data;
        const days = RANGES.find(([id]) => id === range)[2];
        const period = range === 'today' ? 'today' : `last ${days} days`;
        const targetOf = (l) => (data.stats[l.targetKey] || l.targetMt) * days;
        // Output counts only what QC has passed into the tanks. Batches still under QC are shown as
        // awaiting QC and stay out of output, yield and cost until QC decides.
        const awaitingMt = sumOutput(waiting(filteredBatches));
        const alerts = findAlerts(data, canOpen(user, 'qc'));
        return (
          <>
            {dashboards && <DashboardTabs dashboards={dashboards} current="overview" />}
            <PageHeader title="Overview Dashboard" subtitle={`Live · updated ${clockTime(q.at)} · PetroChem Specialities & Bitumens Pvt. Ltd.`}>
              <select id="dash-range-select" aria-label="Date range" style={{ width: 'auto', minWidth: 140 }} value={range} onChange={(e) => { memory.range = e.target.value; setRange(e.target.value); }}>
                {RANGES.map(([id, label]) => <option key={id} value={id}>Date range: {label}</option>)}
              </select>
              {dashboards?.some((d) => d.is_default) && <button type="button" className="btn btn-ghost btn-sm" id="overview-default" disabled={busy} onClick={makeDefault}>Make Overview open first</button>}
              {canOpen(user, 'production') && <button type="button" className="btn btn-primary btn-sm" id="quick-new-batch" onClick={() => navigate('/production')}>+ New Batch</button>}
              {canOpen(user, 'purchases') && <button type="button" className="btn btn-outline btn-sm" id="quick-receive" onClick={() => navigate('/purchases/receipts')}>+ Receive Material</button>}
            </PageHeader>

            <div className={sales ? 'grid-4' : 'grid-2'}>
              <Kpi label="Bitumen in stock" value={`${formatNum(bitumenStock(tanks), 1)} MT`} meta={`≈ ${daysOfCover(data)} days of production`} />
              <Kpi
                label={`Produced ${period} (all lines)`} value={`${formatNum(sumOutput(passed(filteredBatches)), 1)} MT`}
                meta={`QC passed · target ${LINES.reduce((s, l) => s + targetOf(l), 0)} MT${awaitingMt > 0 ? ` · ${formatNum(awaitingMt, 1)} MT awaiting QC` : ''}`}
              />
              {sales && (
                <>
                  <LinkKpi to="/sales/invoices?filter=all" label="Dispatched today" value={`${formatNum(sales.dispatchedTodayMt, 1)} MT`} meta={`${sales.dispatchedTodayTrucks} loads out of the plant`} />
                  <LinkKpi to="/sales/invoices?filter=open" label="Unpaid invoices" value={formatLakhs(sales.receivables)} meta={`${sales.overdueCount} overdue`} />
                </>
              )}
            </div>

            <div className="grid-3">
              {LINES.map((l) => <LineCard key={l.id} line={l} data={data} target={targetOf(l)} costs={costs} />)}
            </div>

            <div className="card trend-card"><h3 className="card-title">Production &amp; consumption – last 30 days</h3><ProductionTrend metrics={metrics} /></div>

            <div className="grid-2">
              <div className="card"><h3 className="card-title">Live inventory (raw + finished)</h3><TankLevels tanks={tanks} /></div>
              <div className="card">
                <h3 className="card-title">Alerts <span className="badge badge-warning">{alerts.length}</span></h3>
                {alerts.map((a) => {
                  const text = <><strong>{a.title}</strong><span>{a.desc}</span></>;
                  return a.to
                    ? <button key={a.desc} type="button" className={`alert-item ${a.type}`} onClick={() => navigate(a.to)}>{text}</button>
                    : <div key={a.desc} className={`alert-item ${a.type}`}>{text}</div>;
                })}
                {!alerts.length && <p className="page-subtitle">All stock levels and QC parameters are normal.</p>}
              </div>
            </div>

            <div className="card">
              <h3 className="card-title">
                Batch tracking · {period}
                <span className="page-subtitle" style={{ fontWeight: 400 }}>Output reaches stock only after QC passes it. Click a row to inspect lot trace{costs && ' & batch cost sheet'}</span>
              </h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Batch</th><th>Line · Grade</th><th>Bitumen used</th><th>Additives</th><th>Output</th><th>Yield</th>{costs && <><th>Raw mat. cost</th><th>₹ / MT</th></>}<th>Operator</th><th>Status</th></tr>
                  </thead>
                  <tbody>
                    {filteredBatches.map((b) => (
                      <tr key={b.id} className="clickable-row" data-batch-id={b.id} onClick={() => setBatchId(b.id)}>
                        <td><strong>{b.batch_no}</strong></td>
                        <td>{lineName(b.line)} · {b.grade}</td>
                        <td>{formatNum(b.bitumen_qty_mt, 2)} MT</td>
                        <td>{formatNum(b.additives_kg, 0)} kg</td>
                        <td>{formatMt(b.finished_qty_mt)} MT</td>
                        <td>{formatNum(b.yield_pct, 1)}%</td>
                        {costs && <><td>{formatINR(b.total_raw_cost)}</td><td>{formatINR(b.cost_per_mt)}</td></>}
                        <td>{b.operator_name || '—'}</td>
                        <td><BatchStatus status={b.status} /></td>
                      </tr>
                    ))}
                    {!filteredBatches.length && <tr><td colSpan={10}>No batches submitted {period}.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            {batchId && <BatchModal id={batchId} onClose={() => setBatchId(null)} />}
          </>
        );
      }}
    </Loaded>
  );
}

function LinkKpi({ to, label, value, meta }) {
  const navigate = useNavigate();
  const { user } = useSession();
  if (!canOpen(user, to.split('/')[1])) return <Kpi label={label} value={value} meta={meta} />;
  return (
    <button type="button" className="card kpi-link" onClick={() => navigate(to)}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-meta">{meta}</div>
    </button>
  );
}

const Metric = ({ label, children }) => <div><div className="line-metric-label">{label}</div><div className="line-metric-val">{children}</div></div>;

function LineCard({ line: { id: line, title }, data, target, costs }) {
  const list = data.filteredBatches.filter((b) => b.line === line);
  const running = runningDraft(data.drafts, line);
  const latest = running || list[0] || data.batches.find((b) => b.line === line);
  return (
    <div className="card">
      <div className="line-card-header">
        <strong>{line} · {title}</strong>
        <span className={`badge ${running ? 'badge-success' : 'badge-neutral'}`}>{running ? 'Running' : 'Idle'}</span>
      </div>
      <div className="line-metrics">
        <Metric label="Current / latest batch">{latest ? `${latest.batch_no.slice(-6)} · ${latest.grade || 'grade not set'}` : '—'}</Metric>
        <Metric label="Output / target">{formatNum(sumOutput(passed(list)), 1)} / {target} MT</Metric>
        <Metric label="Avg yield">{formatNum(average([...passed(list), ...failed(list)], 'yield_pct'), 1)}%</Metric>
        <Metric label="Passed · in QC · failed">{passed(list).length} · {waiting(list).length} · {failed(list).length}</Metric>
      </div>
      {costs && <div className="kpi-meta">Avg cost / MT (QC passed): <strong>{formatINR(average(passed(list), 'cost_per_mt'))}</strong></div>}
    </div>
  );
}

function findAlerts({ qc, tanks, qcFails, sales, correcting }, opensQc) {
  const alerts = [];
  Object.entries(correcting).filter(([, list]) => list.length).forEach(([kind, list]) => alerts.push({
    type: 'warning', title: 'Being corrected', to: opensQc ? `/qc/${kind}` : null, desc: `${list.map((x) => x.no).join(', ')} taken back from QC and not sent again yet.`
  }));
  if (qc.total > 0) {
    const parts = [qc.purchase && plural(qc.purchase, 'goods receipt'), qc.production && plural(qc.production, 'production batch', 'production batches')].filter(Boolean);
    alerts.push({
      type: 'warning', title: 'Awaiting QC', to: opensQc ? `/qc/${qc.purchase ? 'purchase' : 'production'}` : null,
      desc: `${parts.join(' and ')} not yet added to inventory.${opensQc ? ' Open the QC dashboard.' : ' Waiting for QC approval.'}`
    });
  }
  tanks.filter(isLow).forEach((t) => alerts.push({ type: 'danger', title: 'Low stock', desc: lowText(t) }));
  qcFails.forEach((b) => alerts.push({ type: 'danger', title: 'QC fail', desc: `Batch ${b.batch_no} (${b.grade}) rejected by QC, yield ${formatNum(b.yield_pct, 1)}%` }));
  if (sales?.overdueCount > 0) {
    alerts.push({ type: 'warning', title: 'Overdue invoices', desc: `${sales.overdueCount} invoices past due date (${formatLakhs(sales.overdueAmount)})` });
  }
  return alerts;
}
