import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MATERIALS, addDays, materialInfo } from '../../../shared/plant.js';
import { post, useAction } from '../api.js';
import { formatDate, formatINR, formatRate, formatLakhs, formatNum, num, today } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { Badge, Chips, ConfirmModal, EmptyRow, Field, Kpi, Loaded, Modal, Progress, toast } from '../ui.jsx';
import { isLatePo } from './plantParts.jsx';
import { PickList, cleanName } from './setupWindows.jsx';

export const isOpen = (po) => ['Open', 'Partially received'].includes(po.status);

const TONES = { Open: 'primary', 'Partially received': 'warning', Received: 'success', Cancelled: 'neutral' };
const FILTERS = [['open', 'Open'], ['closed', 'Closed'], ['all', 'All']];

export default function PurchaseOrders({ q }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [cancelling, setCancelling] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, run] = useAction();
  const filter = FILTERS.some(([id]) => id === params.get('filter')) ? params.get('filter') : 'open';

  const cancel = () => run(async () => {
    await post(`/purchase-orders/${cancelling.id}/cancel`);
    toast(`${cancelling.po_no} cancelled.`, 'success');
    setCancelling(null);
    q.reload();
  });

  return (
    <Loaded q={q}>
      {({ orders, suppliers, rates }) => {
        const open = orders.filter(isOpen);
        const isLate = (po) => isOpen(po) && isLatePo(po);
        const late = open.filter(isLate);
        const visible = orders.filter((po) => filter === 'all' || isOpen(po) === (filter === 'open'));
        return (
          <>
            <div className="grid-4">
              <Kpi label="Open purchase orders" value={open.length} meta={`${formatLakhs(open.reduce((s, po) => s + po.open_value, 0))} still on order`} />
              <Kpi label="Past expected date" value={late.length} tone={late.length ? 'text-danger' : ''} meta={late.length ? 'Follow up with suppliers' : 'All deliveries on schedule'} />
              <Kpi label="Raised from BOM plans" value={orders.filter((po) => po.source === 'BOM plan').length} meta={`of ${orders.length} purchase orders`} />
              <Kpi label="Fully received" value={orders.filter((po) => po.status === 'Received').length} meta="closed by goods receipts" />
            </div>

            <div className="card">
              <div className="list-toolbar">
                <Chips label="Filter purchase orders" options={FILTERS} active={filter} onSelect={(id) => navigate(`/purchases/orders?filter=${id}`)} />
                <button type="button" className="btn btn-primary btn-sm" id="po-new-btn" onClick={() => setAdding(true)}>+ New purchase order</button>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>PO no.</th><th>Date</th><th>Supplier</th><th style={{ minWidth: 260 }}>Items · received</th><th>Expected</th><th className="num">Amount</th><th>Status</th><th /></tr>
                  </thead>
                  <tbody>
                    {visible.map((po) => (
                      <tr key={po.id}>
                        <td><strong>{po.po_no}</strong><div className="page-subtitle">{po.source}</div></td>
                        <td>{formatDate(po.created_at)}</td>
                        <td>{po.supplier_name || '—'}</td>
                        <td>{po.items.map((it) => <OrderLine key={it.id} it={it} />)}</td>
                        <td className={isLate(po) ? 'text-danger' : ''}>{formatDate(po.expected_date)}{isLate(po) && <div className="page-subtitle">late</div>}</td>
                        <td className="num">{formatINR(po.total)}</td>
                        <td><Badge tone={TONES[po.status]}>{po.status}</Badge></td>
                        <td className="row-actions">
                          {isOpen(po) && po.items.filter((it) => it.received_qty < it.qty * 0.98).map((it) => (
                            <button key={it.id} type="button" className="btn btn-outline btn-sm" onClick={() => navigate(`/purchases/receipts?po=${it.id}`)}>Receive {it.material}</button>
                          ))}
                          {po.status === 'Open' && !po.items.some((it) => it.under_qc_qty > 0) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCancelling(po)}>Cancel</button>}
                        </td>
                      </tr>
                    ))}
                    {!visible.length && <EmptyRow span={8}>No {filter === 'all' ? '' : `${filter} `}purchase orders. Create one here, or from the Bill of Materials tab&apos;s purchase planner.</EmptyRow>}
                  </tbody>
                </table>
              </div>
            </div>

            {cancelling && (
              <ConfirmModal
                title={`Cancel ${cancelling.po_no}?`}
                text="This marks the purchase order as cancelled. Nothing has been received against it, so stock is not affected."
                no="Keep order" yes="Cancel purchase order" busy={busy} onNo={() => setCancelling(null)} onYes={cancel}
              />
            )}
            {adding && <NewOrder suppliers={suppliers} rates={rates} refresh={q.refresh} onClose={() => setAdding(false)} />}
          </>
        );
      }}
    </Loaded>
  );
}

function OrderLine({ it }) {
  const pct = it.qty > 0 ? Math.min(100, Math.round((it.received_qty / it.qty) * 100)) : 0;
  const dec = it.unit === 'MT' ? 2 : 0;
  return (
    <div className="po-line">
      <div className="po-line-head">
        <span><strong>{it.material}</strong> · {formatNum(it.qty, dec)} {it.unit} @ {formatRate(it.rate)}</span>
        <span className="page-subtitle">{formatNum(it.received_qty, dec)} received{it.under_qc_qty > 0 && ` · ${formatNum(it.under_qc_qty, dec)} under QC`}</span>
      </div>
      <Progress thin pct={pct} className={pct >= 98 ? 'done' : ''} />
    </div>
  );
}

function NewOrder({ suppliers, rates, refresh, onClose }) {
  const navigate = useNavigate();
  const materials = MATERIALS.filter((m) => m.purchasable);
  const newLine = (id) => ({ id, material: materials[0].name, qty: '', rate: String(rates[materials[0].name]) });
  const [supplierId, setSupplierId] = useState('');
  const [expectedDate, setExpectedDate] = useState(addDays(today(), 5));
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([newLine(1)]);
  const kept = useKept('purchase order', { supplierId, expectedDate, notes, lines }, (old) => {
    setSupplierId(old.supplierId); setExpectedDate(old.expectedDate); setNotes(old.notes); setLines(old.lines);
  });
  const [busy, run] = useAction({ once: true });
  const setLine = (id, change) => setLines((l) => l.map((line) => (line.id === id ? { ...line, ...change } : line)));
  const amount = (line) => num(line.qty) * num(line.rate);

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const [po] = await post('/purchase-orders', {
        lines: lines.map((l) => ({ material: l.material, qty: num(l.qty), rate: num(l.rate), supplierId: Number(supplierId) })),
        meta: { expectedDate, notes: notes.trim(), source: 'Manual' }
      });
      kept.clear();
      toast(`${po.poNo} created.`, 'success');
      onClose();
      navigate('/purchases/orders');
    });
  };

  return (
    <Modal title="New purchase order" onClose={onClose}>
      <form id="po-form" onSubmit={save}>
        <KeptEntry kept={kept} />
        <div className="form-grid-2">
          <Field label="Supplier">
            <PickList kind="supplier" id="po-supplier" required value={supplierId} options={suppliers.map((s) => [s.id, s.name])} refresh={refresh} onPick={setSupplierId} />
          </Field>
          <Field label="Expected delivery"><input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} /></Field>
        </div>
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="edit-table">
            <thead><tr><th>Material</th><th>Quantity</th><th>Unit</th><th>Rate (₹)</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id} className="po-row">
                  <td>
                    <PickList kind="material" className="po-mat" aria-label="Material" value={line.material} options={materials.map((m) => [m.name, m.name])} nameOf={(f) => cleanName(f.name)} refresh={refresh} onPick={(material) => setLine(line.id, { material, rate: String(rates[material] ?? 0) })} />
                  </td>
                  <td><input type="number" className="po-qty" aria-label="Quantity" min="0" step="0.01" placeholder="0" value={line.qty} onChange={(e) => setLine(line.id, { qty: e.target.value })} /></td>
                  <td>{materialInfo(line.material).unit}</td>
                  <td><input type="number" className="po-rate" aria-label="Rate" min="0" step="0.01" value={line.rate} onChange={(e) => setLine(line.id, { rate: e.target.value })} /></td>
                  <td className="num">{formatINR(amount(line))}</td>
                  <td><button type="button" className="icon-btn danger" aria-label="Remove line" onClick={() => { if (lines.length > 1) setLines(lines.filter((l) => l !== line)); }}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-link" onClick={() => setLines([...lines, newLine(Math.max(...lines.map((l) => l.id)) + 1)])}>+ Add material</button>
        <Field label="Notes" style={{ marginTop: 10 }}><input type="text" maxLength={300} placeholder="Optional: delivery instructions, grade, etc." value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="doc-total-row"><span>Total</span><strong>{formatINR(lines.reduce((s, l) => s + amount(l), 0))}</strong></div>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={() => { kept.clear(); onClose(); }}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Create purchase order</button>
        </div>
      </form>
    </Modal>
  );
}
