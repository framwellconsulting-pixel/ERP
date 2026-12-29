// The curves of ProductionTrend, see plantParts.jsx. A file of its own, so the chart library is only loaded where a chart is shown.
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDate, formatNum } from '../format.js';

const dayText = (iso) => formatDate(iso).slice(0, -5); // "05 Dec", without the year
const axis = { tickLine: false, axisLine: false, tick: { fontSize: 11, fill: 'var(--text-muted)' } };

function DayTooltip({ active, payload, label, series }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="trend-tip">
      <div className="trend-tip-day">{formatDate(label)}</div>
      {series.map((s) => <div key={s.field}><i style={{ background: s.color }} /><strong>{formatNum(payload[0].payload[s.field], 1)} MT</strong> {s.name}</div>)}
    </div>
  );
}

export default function TrendChart({ metrics, series }) {
  const [production, bitumen] = series;
  const dot = (color) => ({ r: 4.5, fill: color, stroke: 'var(--surface)', strokeWidth: 2 });
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={metrics} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} title="Production and bitumen consumed per day">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={production.color} stopOpacity={0.2} />
            <stop offset="100%" stopColor={production.color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="#e8ecf1" />
        <XAxis dataKey="metric_date" tickFormatter={dayText} minTickGap={28} tickMargin={8} {...axis} />
        <YAxis width={34} tickCount={5} allowDecimals={false} {...axis} />
        <Tooltip content={<DayTooltip series={series} />} cursor={{ stroke: '#94a3b8', strokeWidth: 1 }} />
        {/* monotone: a smooth curve that goes through every real figure and never above or below them */}
        <Area type="monotone" dataKey={production.field} stroke={production.color} strokeWidth={2} strokeLinecap="round" fill="url(#trend-fill)" activeDot={dot(production.color)} animationDuration={600} />
        <Line type="monotone" dataKey={bitumen.field} stroke={bitumen.color} strokeWidth={2} strokeLinecap="round" dot={false} activeDot={dot(bitumen.color)} animationDuration={600} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
