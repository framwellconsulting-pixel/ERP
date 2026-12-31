/*
 * What is in stock now, what is still waiting for QC, and the raw material lots behind it. Quantities only, no prices.
 * Not in the menu for now. To bring it back, add it to MENU in App.jsx; for operators also to ROLE_PAGES in
 * session.js and to GET /inventory in backend/routes/dashboards.js.
 */
import { useNavigate, useSearchParams } from 'react-router';
import { tankText } from '../../../shared/plant.js';
import { useApi } from '../api.js';
import { formatDate, formatNum, formatQty, plural } from '../format.js';
import { Badge, Chips, EmptyRow, Kpi, Loaded, PageHeader, percentOf } from '../ui.jsx';
import { TankBar, bitumenStock, isLow } from './plantParts.jsx';

const FILTERS = [
  { id: 'stock', label: 'In stock', empty: 'No raw material lots in stock.', test: (lot) => lot.qc_status === 'Accepted' && lot.remaining_qty > 0.001 },
  { id: 'qc', label: 'Under QC', empty: 'No lots are waiting for QC.', test: (lot) => lot.qc_status === 'Under QC' },
  { id: 'rejected', label: 'Rejected', empty: 'No lots have been rejected.', test: (lot) => lot.qc_status === 'Rejected' }
];
const LOT_BADGES = { Accepted: ['success', 'In stock'], 'Under QC': ['warning', 'Under QC'], Rejected: ['danger', 'Rejected'] };

export default function Inventory() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const filter = FILTERS.find((f) => f.id === params.get('filter')) || FILTERS[0];
  const q = useApi('/inventory', { live: true });
  return (
    <Loaded q={q}>
      {({ tanks, materials, lots, waitingReceipts, waitingBatches }) => {
        const finishedMt = tanks.filter((t) => t.category.startsWith('finished')).reduce((s, t) => s + t.current_mt, 0);
        const heldMt = tanks.filter((t) => t.category !== 'diesel').reduce((s, t) => s + t.under_qc_mt, 0);
        const heldDiesel = materials.find((m) => m.material === 'Diesel').underQc;
        const low = tanks.filter(isLow);
        const visible = lots.filter(filter.test);
        return (
          <>
            <PageHeader title="Inventory" subtitle="Stock goes up only when QC approves a receipt or batch. Rejected material is never added.">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/purchases/receipts')}>+ Receive Material</button>
            </PageHeader>

            <div className="grid-4">
              <Kpi label="Bitumen in stock" value={`${formatNum(bitumenStock(tanks), 1)} MT`} meta={`across ${tanks.filter((t) => ['bitumen', 'bitumen_other'].includes(t.category)).length} tanks`} />
              <Kpi label="Finished goods in stock" value={`${formatNum(finishedMt, 1)} MT`} meta="all lines, QC passed" />
              <Kpi label="Waiting for QC" value={`${formatNum(heldMt, 1)} MT`} tone={heldMt > 0 ? 'text-warning' : ''} meta={`${heldDiesel > 0 ? `and ${formatQty(heldDiesel, 'L')} of diesel · ` : ''}${plural(waitingReceipts, 'receipt')} · ${plural(waitingBatches, 'batch', 'batches')} · not in stock`} />
              <Kpi label="Tanks at reorder level" value={low.length} tone={low.length ? 'text-danger' : ''} meta={low.map((t) => t.name).join(', ') || 'All levels normal'} />
            </div>

            <div className="grid-2">
              <div className="card">
                <h3 className="card-title">Tank levels</h3>
                {tanks.map((t) => (
                  <TankBar key={t.id} tank={t} note={t.under_qc_mt > 0 && `${tankText(t, t.under_qc_mt, 2)} waiting for QC, not in this tank yet`}>
                    {tankText(t, t.current_mt)} of {tankText(t, t.capacity_mt, 0)} · {percentOf(t)}%{isLow(t) && ' · low'}
                  </TankBar>
                ))}
              </div>
              <div className="card">
                <h3 className="card-title">Raw material stock</h3>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Material</th><th className="num">In stock</th><th className="num">Under QC</th></tr></thead>
                    <tbody>
                      {materials.map((m) => (
                        <tr key={m.material}>
                          <td><strong>{m.material}</strong></td>
                          <td className="num">{formatQty(m.available, m.unit)}</td>
                          <td className="num">{m.underQc > 0 ? formatQty(m.underQc, m.unit) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="card">
              <h3 className="card-title">Raw material lots</h3>
              <div className="list-toolbar">
                <Chips label="Filter raw material lots" options={FILTERS.map((f) => [f.id, `${f.label} (${lots.filter(f.test).length})`])} active={filter.id} onSelect={(id) => navigate(`/inventory?filter=${id}`)} />
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Lot no.</th><th>Material</th><th>Supplier</th><th>Tank</th><th>Received</th><th className="num">Received qty</th><th className="num">In stock</th><th>Status</th></tr></thead>
                  <tbody>
                    {visible.map((lot) => {
                      const accepted = lot.qc_status === 'Accepted';
                      const [tone, text] = LOT_BADGES[lot.qc_status] || ['neutral', lot.qc_status];
                      return (
                        <tr key={lot.lot_no}>
                          <td><code>{lot.lot_no}</code></td>
                          <td>{lot.material}</td>
                          <td>{lot.supplier_name || '—'}</td>
                          <td>{(accepted && lot.tank_name) || '—'}</td>
                          <td>{formatDate(lot.received_at)}</td>
                          <td className="num">{formatQty(lot.received_qty, lot.unit)}</td>
                          <td className="num">{formatQty(accepted ? lot.remaining_qty : 0, lot.unit)}</td>
                          <td><Badge tone={tone}>{text}</Badge></td>
                        </tr>
                      );
                    })}
                    {!visible.length && <EmptyRow span={8}>{filter.empty}</EmptyRow>}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        );
      }}
    </Loaded>
  );
}
