/*
 * QC: one page, two tabs. Goods receipts waiting for incoming-material QC, and batches waiting for finished-product QC.
 * Nothing reaches inventory until QC approves it with remarks and a QC report file.
 */
import { useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { post, useAction, useApi } from '../api.js';
import { BITUMEN, isInLitres, lineInfo, lineName, loadText } from '../../../shared/plant.js';
import { containersText, exactQty, formatDate, formatINR, formatMt, formatNum, formatQty, mtDecimals, today } from '../format.js';
import { KeptEntry, useKept } from '../kept.jsx';
import { seesCosts, useSession } from '../session.js';
import { Badge, Chips, DetailGrid, EmptyRow, Kpi, Loaded, Modal, PageHeader, SubTabs, toast } from '../ui.jsx';
import { UploadNote, useUpload } from '../upload.jsx';
import { BeingCorrected, EditEntry } from './corrections.jsx';

const FILTERS = [['pending', 'Under QC'], ['Approved', 'Approved'], ['Rejected', 'Rejected'], ['all', 'All']];
const MAX_FILE_MB = 15; // the server checks it again, with the file type

const qtyText = (r) => formatQty(r.qty, r.unit);
const stampText = (stamp) => (stamp ? `${formatDate(stamp)} ${stamp.slice(11, 16)}`.trim() : '—');

function ageText(stamp) {
  const since = Date.parse(`${stamp.replace(' ', 'T')}+05:30`); // stamps are Indian time
  if (Number.isNaN(since)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - since) / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

const QcStatus = ({ status }) => <Badge tone={{ Approved: 'success', Rejected: 'danger' }[status] || 'warning'}>{status === 'Pending' ? 'Under QC' : status}</Badge>;

export default function Qc() {
  const navigate = useNavigate();
  const tab = useLocation().pathname.split('/')[2];
  const [params] = useSearchParams();
  const [reviewing, setReviewing] = useState(null);
  const q = useApi('/qc', { live: true });
  if (!['purchase', 'production'].includes(tab)) return <Navigate to="/qc/purchase" replace />;

  const filter = FILTERS.some(([id]) => id === params.get('filter')) ? params.get('filter') : 'pending';
  const isPurchase = tab === 'purchase';
  return (
    <Loaded q={q}>
      {(data) => {
        const list = data[tab];
        const pending = list.filter((r) => r.status === 'Pending').sort((a, b) => (a.requested_at < b.requested_at ? -1 : 1));
        const oldest = pending[0];
        const decidedToday = (status) => list.filter((r) => r.status === status && r.decided_at?.slice(0, 10) === today()).length;
        const heldMt = pending.filter((r) => !isPurchase || !isInLitres(r.material)).reduce((s, r) => s + (isPurchase ? r.net_mt : r.finished_qty_mt), 0);
        const heldLitres = isPurchase ? pending.filter((r) => isInLitres(r.material)).reduce((s, r) => s + r.qty, 0) : 0;
        const visible = filter === 'pending' ? pending : list.filter((r) => filter === 'all' || r.status === filter);
        return (
          <>
            <PageHeader title="QC Dashboard" subtitle="Approve or reject incoming material and production batches. Approved items are added to stock; rejected items are not." />
            <SubTabs
              active={tab} onSelect={(id) => navigate(`/qc/${id}`)}
              tabs={[{ id: 'purchase', label: 'Purchases', count: data.counts.purchase }, { id: 'production', label: 'Production batches', count: data.counts.production }]}
            />
            <div className="grid-4">
              <Kpi label="Awaiting QC" value={pending.length} tone={pending.length ? 'text-warning' : ''} meta={`${formatNum(heldMt, 2)} MT${heldLitres ? ` and ${formatQty(heldLitres, 'L')} of diesel` : ''} ${isPurchase ? 'received' : 'produced'}, not yet in stock`} />
              <Kpi label="Oldest waiting" value={oldest ? ageText(oldest.requested_at) : '—'} meta={oldest ? oldest.grn_no || oldest.batch_no : 'Queue is clear'} />
              <Kpi label="Approved today" value={decidedToday('Approved')} meta="added to inventory" />
              <Kpi label="Rejected today" value={decidedToday('Rejected')} tone={decidedToday('Rejected') ? 'text-danger' : ''} meta="kept out of stock" />
            </div>

            <BeingCorrected kind={tab} list={data.correcting[tab]} />

            <div className="card">
              <div className="list-toolbar"><Chips label="Filter QC requests" options={FILTERS} active={filter} onSelect={(id) => navigate(`/qc/${tab}?filter=${id}`)} /></div>
              <div className="table-wrap">
                <table className="qc-table">
                  <thead>
                    {isPurchase
                      ? <tr><th>QC no.</th><th>Receipt · lot</th><th>Material</th><th className="num">Qty</th><th>Supplier</th><th>Sent to QC</th><th>Status</th><th /></tr>
                      : <tr><th>QC no.</th><th>Batch</th><th>Line · grade</th><th className="num">Output</th><th className="num">Yield</th><th>Output tank</th><th>Sent to QC</th><th>Status</th><th /></tr>}
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.id}>
                        <td><strong>{r.qc_no}</strong><div className="page-subtitle">by {r.requested_by || '—'}</div></td>
                        {isPurchase ? (
                          <>
                            <td>{r.grn_no}<div className="page-subtitle"><code>{r.lot_no}</code></div></td>
                            <td>{r.material}{r.po_no && <div className="page-subtitle">{r.po_no}</div>}</td>
                            <td className="num">{qtyText(r)}</td>
                            <td>{r.supplier_name || '—'}</td>
                          </>
                        ) : (
                          <>
                            <td>{r.batch_no}</td>
                            <td>{lineName(r.line)} · {r.grade}</td>
                            <td className="num">{formatMt(r.finished_qty_mt)} MT<div className="page-subtitle containers-line">{containersText(r.containers)}</div></td>
                            <td className="num">{formatNum(r.yield_pct, 1)}%</td>
                            <td>{r.tank_name || '—'}</td>
                          </>
                        )}
                        <td>{stampText(r.requested_at)}<div className="page-subtitle">{r.status === 'Pending' ? `waiting ${ageText(r.requested_at)}` : r.decided_by}</div></td>
                        <td><QcStatus status={r.status} /></td>
                        <td className="row-actions"><button type="button" className={`btn ${r.status === 'Pending' ? 'btn-primary' : 'btn-outline'} btn-sm`} data-qc-open={r.id} onClick={() => setReviewing(r)}>{r.status === 'Pending' ? 'Review' : 'View'}</button></td>
                      </tr>
                    ))}
                    {!visible.length && <EmptyRow span={isPurchase ? 8 : 9}>{filter === 'pending' ? `Nothing waiting. New ${isPurchase ? 'goods receipts' : 'production batches'} appear here when they are submitted.` : 'No QC requests match this filter.'}</EmptyRow>}
                  </tbody>
                </table>
              </div>
            </div>
            {reviewing && (
              <Review
                r={reviewing} isPurchase={isPurchase} onClose={() => setReviewing(null)}
                onDecided={() => { setReviewing(null); navigate(`/qc/${tab}?filter=${filter}`); }}
              />
            )}
          </>
        );
      }}
    </Loaded>
  );
}

// ---------- Review window ----------

// What approving does to the stock.
function effectText(r, isPurchase) {
  if (isPurchase) return `+${qtyText(r)} ${r.material} added to stock`;
  if (r.stock_posted) return `no stock change (this batch was recorded before QC approval was required, so its output is already in ${r.tank_name || 'the output tank'})`;
  return `+${formatMt(r.finished_qty_mt)} MT ${r.grade} into ${r.tank_name || 'the output tank'}`;
}

function rejectText(r, isPurchase) {
  if (isPurchase) return 'nothing is added to stock';
  const tank = r.tank_name || 'the output tank';
  return `${r.stock_posted ? `${formatMt(r.finished_qty_mt)} MT is taken back out of ${tank}` : `nothing is added to stock and the batch is not moved to ${tank}`}; raw material already used stays deducted`;
}

function Review({ r, isPurchase, onClose, onDecided }) {
  return (
    <Modal title={`QC review · ${r.qc_no}`} wide onClose={onClose}>
      <div className="qc-review-head">
        <div>
          <strong>{isPurchase ? `${r.material} · ${r.grn_no}` : `${r.grade} · ${r.batch_no}`}</strong>
          <div className="page-subtitle">{isPurchase ? 'Incoming material' : 'Production batch'} · sent to QC {stampText(r.requested_at)}{r.reopened_by && ` · corrected by ${r.reopened_by}`}</div>
        </div>
        <QcStatus status={r.status} />
      </div>
      {isPurchase ? <ReceiptDetails r={r} /> : <BatchDetails r={r} />}
      {r.status === 'Pending' ? (
        <>
          <div className="qc-effect">
            <div><strong>Approve:</strong> {effectText(r, isPurchase)}{isPurchase && `; the lot becomes usable in batches${r.po_no ? ` and the ${r.po_no} line is marked received` : ''}`}.</div>
            <div><strong>Reject:</strong> {rejectText(r, isPurchase)}.</div>
          </div>
          <DecisionForm r={r} isPurchase={isPurchase} onClose={onClose} onDecided={onDecided} />
        </>
      ) : <Decision r={r} onClose={onClose} />}
    </Modal>
  );
}

function ReceiptDetails({ r }) {
  // QC checks quality and quantity; prices are not for QC, and the server does not send them to QC.
  const costs = seesCosts(useSession().user);
  return (
    <DetailGrid items={[
      ['Goods receipt', <strong>{r.grn_no}</strong>],
      ['Lot no.', <code>{r.lot_no}</code>],
      ['Material', r.material],
      ['Net received', qtyText(r)],
      ['Qty as per challan', loadText(r.material, r.challan_qty_mt, mtDecimals(r.challan_qty_mt))],
      ['Supplier', r.supplier_name || '—'],
      ['Challan no.', r.challan_no || '—'],
      ['Vehicle', r.vehicle_no || '—'],
      ['Purchase order', r.po_no || 'Spot purchase'],
      ['Landed cost', costs ? `${formatINR(r.landed_cost_per_unit)} / ${r.unit}` : null],
      ['Received', `${stampText(r.received_at)} · ${r.requested_by || '—'}`],
      ['Stores remarks', r.source_remarks || '—']
    ]}
    />
  );
}

function BatchDetails({ r }) {
  const costs = seesCosts(useSession().user);
  const q = useApi(`/batches/${r.ref_id}`);
  return (
    <>
      <DetailGrid items={[
        ['Batch', <strong>{r.batch_no}</strong>],
        ['Line · grade', `${lineName(r.line)} · ${r.grade}`],
        ['Finished qty', `${formatMt(r.finished_qty_mt)} MT`],
        ['Containers', containersText(r.containers) || null],
        ['Bitumen used', `${formatNum(r.bitumen_qty_mt, 2)} MT`],
        ['Yield', `${formatNum(r.yield_pct, 1)}%`],
        ['Cost per MT', costs ? formatINR(r.cost_per_mt) : null],
        ['Output tank', r.tank_name || '—'],
        ['Run time', [r.start_time, r.end_time].filter(Boolean).join(' – ') || '—'],
        ['Bitumen temp', `${formatNum(r.bitumen_temp_c, 0)} °C`],
        ...(lineInfo(r.line)?.soap
          ? [['Soap solution pH', formatNum(r.soap_ph, 1)]]
          : [['Blending temp', `${formatNum(r.blending_temp_c, 0)} °C`], ['Mixing time', `${formatNum(r.mixing_time_min, 0)} min`]]),
        ['Submitted', `${stampText(r.requested_at)} · ${r.requested_by || '—'}`],
        ['Operator remarks', r.source_remarks || '—']
      ]}
      />
      <Loaded q={q}>
        {({ materials }) => materials.length > 0 && (
          <>
            <h4 className="qc-subhead">Raw material used</h4>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Material</th><th>Lot no.</th><th className="num">Qty</th>{costs && <th className="num">Cost</th>}</tr></thead>
                <tbody>
                  {materials.map((m) => (
                    <tr key={m.id}><td>{m.material}</td><td><code>{m.lot_no || '—'}</code></td><td className="num">{exactQty(m.qty, m.unit)}</td>{costs && <td className="num">{formatINR(m.cost)}</td>}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

function Decision({ r, onClose }) {
  const openFile = () => {
    if (r.file_key) window.open(`/api/qc/${r.id}/file`, '_blank', 'noopener');
    // Decisions in the demo history name their report but have no file.
    else toast(`${r.file_name} is filed with the QC lab records. Only reports attached in this ERP can be opened here.`);
  };
  return (
    <>
      <h4 className="qc-subhead">QC decision</h4>
      <DetailGrid items={[
        ['Decision', <QcStatus status={r.status} />],
        ['Decided by', r.decided_by || '—'],
        ['Decided at', stampText(r.decided_at)],
        ['QC report', <button type="button" className="btn btn-link qc-file-link" id="qc-file-open" onClick={openFile}>{r.file_name || '—'}</button>]
      ]}
      />
      <div className="qc-remarks"><span>QC remarks</span><p>{r.remarks || '—'}</p></div>
      <div className="modal-actions"><button type="button" className="btn btn-outline" id="qc-close" onClick={onClose}>Close</button></div>
    </>
  );
}

function hintFor(r, isPurchase) {
  if (isPurchase) {
    if (isInLitres(r.material)) return 'e.g. Density 0.832 at 15 °C, clear, no water found';
    return r.material === BITUMEN ? 'e.g. Penetration 62 dmm, softening point 49 °C: within VG-30 spec'
      : `e.g. Appearance, pH and assay checked against the supplier COA: ${r.material} within spec`;
  }
  if (lineInfo(r.line)?.soap) return 'e.g. Residue 62%, viscosity 28 s, sieve 0.03%: within IS 8887 limits';
  return r.line === 'Line 2' ? 'e.g. Softening point 62 °C, elastic recovery 78%: within IS 15462 limits' : 'e.g. Softening point 52 °C, elastic recovery 50%: within limits';
}

function DecisionForm({ r, isPurchase, onClose, onDecided }) {
  const [remarks, setRemarks] = useState('');
  const kept = useKept(`qc ${r.id}`, remarks, setRemarks);
  const [error, setError] = useState('');
  const remarksRef = useRef(null);
  const fileRef = useRef(null);
  const upload = useUpload();
  const [busy, run] = useAction({ onError: (err) => setError(err.message) });
  const alreadyInStock = !isPurchase && Boolean(r.stock_posted);

  const decide = (decision) => {
    setError('');
    const { file } = upload;
    const missing = [!remarks.trim() && 'QC remarks', !file && 'a QC report file'].filter(Boolean);
    if (missing.length) {
      setError(`Add ${missing.join(' and ')} first. Until then this ${isPurchase ? 'receipt' : 'batch'} stays under QC.`);
      (remarks.trim() ? fileRef : remarksRef).current.focus();
      return;
    }
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setError(`The QC file is ${(file.size / 1048576).toFixed(1)} MB. Attach a file of ${MAX_FILE_MB} MB or less.`);
      return;
    }
    run(async () => {
      const form = new FormData();
      form.append('decision', decision);
      form.append('remarks', remarks.trim());
      form.append('file', file);
      await post(`/qc/${r.id}/decision`, form);
      kept.clear();
      toast(decision === 'Approved'
        ? `${r.qc_no} approved. ${alreadyInStock ? 'Stock unchanged.' : `${effectText(r, isPurchase)} added to inventory.`}`
        : `${r.qc_no} rejected. ${alreadyInStock ? `${formatMt(r.finished_qty_mt)} MT taken out of stock.` : 'Nothing was added to stock.'}`, 'success');
      onDecided();
    });
  };

  return (
    <form id="qc-form" noValidate onSubmit={(e) => e.preventDefault()}>
      <h4 className="qc-subhead">QC decision</h4>
      <KeptEntry kept={kept} />
      <div className="form-group">
        <label htmlFor="qc-remarks" className="req">QC remarks</label>
        <textarea id="qc-remarks" ref={remarksRef} rows={3} placeholder={hintFor(r, isPurchase)} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </div>
      <div className="form-group" style={{ marginTop: 12 }}>
        <label htmlFor="qc-file" className="req">QC report file</label>
        <input type="file" id="qc-file" ref={fileRef} onChange={upload.choose} accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt" style={{ padding: 5 }} />
        <div className="field-hint">Lab test report or signed QC sheet, up to {MAX_FILE_MB} MB. Big photos are made smaller; other files are never changed.</div>
        <UploadNote up={upload} />
      </div>
      {error && <div id="qc-error" className="form-error" role="alert">{error}</div>}
      <div className="modal-actions">
        {!alreadyInStock && <EditEntry kind={isPurchase ? 'purchase' : 'production'} id={r.ref_id} no={r.grn_no || r.batch_no} />}
        <button type="button" className="btn btn-outline" id="qc-close" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-danger" data-qc-decision="Rejected" disabled={busy || upload.busy} onClick={() => decide('Rejected')}>Reject</button>
        <button type="button" className="btn btn-primary" data-qc-decision="Approved" disabled={busy || upload.busy} onClick={() => decide('Approved')}>{alreadyInStock ? 'Approve' : 'Approve & add to stock'}</button>
      </div>
    </form>
  );
}
