// Pieces the overview, the custom dashboards, production and inventory share.
import { useApi } from '../api.js';
import { formatINR, formatNum, litres, today } from '../format.js';
import { seesCosts, useSession } from '../session.js';
import { Badge, Modal, Progress, percentOf } from '../ui.jsx';

const BATCH_TONES = { Done: 'success', 'In progress': 'primary', 'QC fail': 'danger', 'Under QC': 'warning' };
export const BatchStatus = ({ status }) => <Badge tone={BATCH_TONES[status]}>{status}</Badge>;

export const sumOutput = (batches) => batches.reduce((s, b) => s + (b.finished_qty_mt || 0), 0);
export const bitumenStock = (tanks) => tanks.filter((t) => t.category === 'bitumen').reduce((s, t) => s + t.current_mt, 0);
export function daysOfCover({ tanks, metrics }) {
  const perDay = metrics.length ? metrics.reduce((s, m) => s + m.bitumen_consumed_mt, 0) / metrics.length : 0;
  return perDay > 0 ? Math.round(bitumenStock(tanks) / perDay) : 0;
}
export const dieselNote = ({ usedToday, daysLeft }) => `${litres(usedToday)} used today${daysLeft === null ? '' : ` · ≈ ${daysLeft} days left`}`;
/** A draft started today is a batch the line is running now. */
export const runningDraft = (drafts, line) => drafts.find((b) => b.line === line && b.created_at.slice(0, 10) === today());

export const isLow = (tank) => percentOf(tank) <= tank.reorder_pct;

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
export const TankLevels = ({ tanks }) => tanks.map((t) => <TankBar key={t.id} tank={t}>{formatNum(t.current_mt, 1)} MT · {percentOf(t)}%{isLow(t) && ' · reorder'}</TankBar>);

export function ProductionTrend({ metrics }) {
  if (!metrics.length) return <p className="page-subtitle">No 30-day data available.</p>;
  const [w, h, pad] = [360, 155, 16];
  const max = Math.max(...metrics.map((m) => Math.max(m.production_mt, m.bitumen_consumed_mt)), 50);
  const x = (i) => pad + (i / Math.max(metrics.length - 1, 1)) * (w - pad * 2);
  const y = (value) => h - pad - (value / max) * (h - pad * 2);
  const points = (field) => metrics.map((m, i) => `${x(i).toFixed(1)},${y(m[field]).toFixed(1)}`).join(' ');
  return (
    <>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Production and bitumen consumed per day" style={{ width: '100%', height: 170, background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 6 }}>
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#cbd5e1" strokeWidth="1" />
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#cbd5e1" strokeWidth="1" />
        <line x1={pad} y1={h / 2} x2={w - pad} y2={h / 2} stroke="#e2e8f0" strokeDasharray="3,3" strokeWidth="1" />
        <polyline fill="none" stroke="#111827" strokeWidth="2.2" points={points('production_mt')} />
        <polyline fill="none" stroke="#2563eb" strokeWidth="2" strokeDasharray="5,4" points={points('bitumen_consumed_mt')} />
      </svg>
      <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: '#5b6472', marginTop: 8 }}>
        <span><strong style={{ color: '#111827' }}>—</strong> Solid = production (MT)</span>
        <span><strong style={{ color: '#2563eb' }}>--</strong> Dashed = bitumen consumed (MT)</span>
      </div>
    </>
  );
}

const Figure = ({ label, children }) => <div className="card" style={{ padding: 10 }}><div className="kpi-label">{label}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{children}</div></div>;

/** One batch with the lots it used; with costs for the manager. */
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
          <div className="page-subtitle">Date: {batch.created_at} · Operator: {batch.operator_name || '—'}</div>
        </div>
        <div><BatchStatus status={batch.status} /></div>
      </div>
      <div className="grid-3" style={{ marginBottom: 14 }}>
        <Figure label="Finished Output">{formatNum(batch.finished_qty_mt, 2)} MT</Figure>
        {costs ? (
          <>
            <Figure label="Total Raw Cost">{formatINR(batch.total_raw_cost)}</Figure>
            <Figure label="Cost per MT">{formatINR(batch.cost_per_mt)}</Figure>
          </>
        ) : <Figure label="Yield">{formatNum(batch.yield_pct, 1)}%</Figure>}
      </div>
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
                {costs && <><td>{formatINR(m.rate)}</td><td>{formatINR(m.cost)}</td><td>{batch.total_raw_cost > 0 ? ((m.cost / batch.total_raw_cost) * 100).toFixed(1) : '0.0'}%</td></>}
              </tr>
            ))}
            {!materials.length && <tr><td colSpan={6}>No material breakdown recorded.</td></tr>}
          </tbody>
        </table>
      </div>
      {batch.remarks && <p style={{ marginTop: 12, fontSize: 12.5, color: '#5b6472' }}><strong>Remarks:</strong> {batch.remarks}</p>}
    </Modal>
  );
}
