// Pieces the overview, the custom dashboards, production and inventory share.
import { Suspense, lazy } from 'react';
import { tankText } from '../../../shared/plant.js';
import { useApi } from '../api.js';
import { containersText, formatDate, formatINR, formatRate, formatMt, formatNum, today } from '../format.js';
import { seesCosts, useSession } from '../session.js';
import { Badge, Modal, Progress, percentOf } from '../ui.jsx';
import { EditEntry } from './corrections.jsx';

const BATCH_TONES = { Done: 'success', 'In progress': 'primary', 'QC fail': 'danger', 'Under QC': 'warning' };
export const BatchStatus = ({ status }) => <Badge tone={BATCH_TONES[status]}>{status}</Badge>;

export const sumOutput = (batches) => batches.reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
export const bitumenStock = (tanks) => tanks.filter((t) => ['bitumen', 'bitumen_other'].includes(t.category)).reduce((s, t) => s + t.current_mt, 0);
/** How long the bitumen lasts, at the use of the last 30 days, or since the first batch in a plant that started later. */
export function coverText({ tanks, metrics, batches }) {
  const first = batches.at(-1)?.created_at.slice(0, 10) || '';
  const days = metrics.filter((m) => m.metric_date >= first);
  const perDay = days.reduce((s, m) => s + m.bitumen_consumed_mt, 0) / (days.length || 1);
  return perDay > 0 ? `≈ ${Math.round(bitumenStock(tanks) / perDay)} days of production` : 'no use in the last 30 days';
}
// Averages by weight: a small trial batch counts for little.
export const averageCost = (batches) => sumOutput(batches) && batches.reduce((s, b) => s + b.cost_per_mt * (b.finished_qty_mt || 0), 0) / sumOutput(batches);
export function averageYield(batches) {
  const list = batches.filter((b) => b.yield_pct > 0);
  const input = list.reduce((s, b) => s + b.finished_qty_mt / b.yield_pct, 0);
  return input > 0 ? sumOutput(list) / input : 0;
}
/** Past its date, and something has still not arrived. Goods that wait for QC are here. */
export const isLatePo = (po) => Boolean(po.expected_date) && po.expected_date < today() && po.items.some((it) => it.pending_qty > it.under_qc_qty);
/** A draft started today is a batch the line is running now. */
export const runningDraft = (drafts, line) => drafts.find((b) => b.line === line && b.created_at.slice(0, 10) === today());

export const isLow = (tank) => tank.reorder_pct > 0 && percentOf(tank) <= tank.reorder_pct; // 0%: no alert wanted
export const lowText = (tank) => `${tank.name} at ${percentOf(tank)}%, ${tankText(tank, tank.current_mt)} left (reorder at ${tank.reorder_pct}%)`;

/** note: a line under the bar. */
export function TankBar({ tank, note, children }) {
  const low = isLow(tank);
  return (
    <div className="tank-item">
      <div className="tank-row"><span>{tank.name}</span><span className={low ? 'low-flag' : ''}>{children}</span></div>
      <Progress pct={percentOf(tank)} className={low ? 'low' : ''} />
      {note && <div className="page-subtitle">{note}</div>}
    </div>
  );
}
export const TankLevels = ({ tanks }) => tanks.map((t) => <TankBar key={t.id} tank={t}>{tankText(t, t.current_mt)} · {percentOf(t)}%{isLow(t) && ' · reorder'}</TankBar>);

const TrendChart = lazy(() => import('./TrendChart.jsx'));
const TREND = [
  { field: 'production_mt', name: 'Production', color: '#1d4ed8' },
  { field: 'bitumen_consumed_mt', name: 'Bitumen consumed', color: '#d97706' }
];

/** Production that passed QC and bitumen used, per day. The table holds the same figures as the curves. */
export function ProductionTrend({ metrics }) {
  if (!metrics.some((m) => TREND.some((s) => m[s.field] > 0))) return <p className="page-subtitle">No batches in the last 30 days.</p>;
  return (
    <div className="trend">
      <div className="trend-legend">
        {TREND.map((s) => <div key={s.field}><span><i style={{ background: s.color }} />{s.name}</span><strong>{formatNum(metrics.reduce((t, m) => t + m[s.field], 0), 1)} MT</strong></div>)}
      </div>
      <div className="trend-plot"><Suspense fallback={null}><TrendChart metrics={metrics} series={TREND} /></Suspense></div>
      <details>
        <summary>Show as table</summary>
        <div className="trend-table">
          <table>
            <thead><tr><th>Day</th>{TREND.map((s) => <th key={s.field} className="num">{s.name} (MT)</th>)}</tr></thead>
            <tbody>{metrics.toReversed().map((m) => <tr key={m.metric_date}><td>{formatDate(m.metric_date)}</td>{TREND.map((s) => <td key={s.field} className="num">{formatNum(m[s.field], 2)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

const Figure = ({ label, children }) => <div className="card" style={{ padding: 10 }}><div className="kpi-label">{label}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{children}</div></div>;

/** One batch with the lots it used; with costs for those who may see them. */
export function BatchModal({ id, onClose }) {
  const costs = seesCosts(useSession().user);
  const { data, error } = useApi(`/batches/${id}`);
  if (error) return <Modal title="Batch" onClose={onClose}><p className="form-error">{error.message}</p></Modal>;
  if (!data?.batch) return null;
  const { batch, materials } = data;
  return (
    <Modal title={`${costs ? 'Batch Cost Sheet' : 'Batch Details'} · ${batch.batch_no}`} onClose={onClose}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <strong>{batch.batch_no}</strong> · {batch.line} · {batch.grade}
          <div className="page-subtitle">Date: {batch.created_at} · Operator: {batch.operator_name || '—'}{batch.reopened_by && ` · corrected by ${batch.reopened_by}`}</div>
        </div>
        <div><BatchStatus status={batch.status} /></div>
      </div>
      <div className="grid-3" style={{ marginBottom: 14 }}>
        <Figure label="Finished Output">{formatMt(batch.finished_qty_mt)} MT</Figure>
        {costs ? (
          <>
            <Figure label="Total Raw Cost">{formatINR(batch.total_raw_cost)}</Figure>
            <Figure label="Cost per MT">{formatINR(batch.cost_per_mt)}</Figure>
          </>
        ) : <Figure label="Yield">{formatNum(batch.yield_pct, 1)}%</Figure>}
      </div>
      {batch.containers.length > 0 && <p id="batch-containers" style={{ margin: '0 0 14px' }}><strong>Containers:</strong> {containersText(batch.containers)}</p>}
      <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>Raw Material Lot Trace{costs && ' & Cost Sheet'}</h4>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Material</th><th>Lot No.</th><th>Qty</th>{costs && <><th>Rate (₹)</th><th>Cost (₹)</th><th>% of Total</th></>}</tr></thead>
          <tbody>
            {materials.map((m) => (
              <tr key={m.id}>
                <td>{m.material}</td>
                <td><code>{m.lot_no || '—'}</code></td>
                <td>{formatNum(m.qty, 2)} {m.unit}</td>
                {costs && <><td>{formatRate(m.rate)}</td><td>{formatINR(m.cost)}</td><td>{batch.total_raw_cost > 0 ? ((m.cost / batch.total_raw_cost) * 100).toFixed(1) : '0.0'}%</td></>}
              </tr>
            ))}
            {!materials.length && <tr><td colSpan={6}>No material breakdown recorded.</td></tr>}
          </tbody>
        </table>
      </div>
      {batch.status === 'Under QC' && <div className="line-buttons"><EditEntry kind="production" id={batch.id} no={batch.batch_no} /></div>}
      {batch.remarks && <p style={{ marginTop: 12, fontSize: 12.5, color: '#5b6472' }}><strong>Remarks:</strong> {batch.remarks}</p>}
    </Modal>
  );
}
