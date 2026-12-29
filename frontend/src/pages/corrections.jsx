// Correcting a batch or a goods receipt that still waits for QC. Only the Manager and the Owner can.
import { useNavigate } from 'react-router';
import { post, url, useAction } from '../api.js';
import { lineName } from '../../../shared/plant.js';
import { formatDate } from '../format.js';
import { isManager, useSession } from '../session.js';
import { toast } from '../ui.jsx';

const addressOf = (kind, { id, line }) => (kind === 'production' ? url('/production', { line, draft: id }) : url('/purchases/receipts', { draft: id }));

/** Takes the entry back from QC and opens it in its form. */
export function EditEntry({ kind, id, no }) {
  const navigate = useNavigate();
  const { user } = useSession();
  const [busy, run] = useAction({ once: true });
  if (!isManager(user)) return null;
  const isBatch = kind === 'production';
  const reopen = () => {
    if (!window.confirm(`Edit ${no}? It leaves the QC list${isBatch ? ' and its raw material goes back to the tanks' : ''} until you send it to QC again.`)) return;
    run(async () => {
      const entry = await post(`/${isBatch ? 'batches' : 'receipts'}/${id}/reopen`);
      toast(`${no} is open as a draft. Correct it, then send it to QC again.`, 'success');
      navigate(addressOf(kind, entry));
    });
  };
  return <button type="button" className="btn btn-outline" id="edit-entry" data-once disabled={busy} onClick={reopen}>Edit {isBatch ? 'batch' : 'receipt'}</button>;
}

/** On the form of an entry that was taken back. */
export const CorrectionNote = ({ draft, isBatch }) => (
  <div className="form-warning" id="correction-note" style={{ marginBottom: 14 }}>
    {isBatch ? draft.batch_no : draft.grn_no} was taken back from QC by {draft.reopened_by}. {isBatch && 'Its raw material is back in the tanks. '}It keeps its number and its day, {formatDate(draft.created_at)}. Send it to QC again when it is right.
  </div>
);

/** In place of the form, for everyone who may not finish it. */
export const LockedEntry = ({ draft, isBatch, onNew }) => (
  <div className="card" id="locked-entry">
    <h3 className="card-title">{isBatch ? draft.batch_no : draft.grn_no} is being corrected</h3>
    <p className="page-subtitle">{draft.reopened_by} took it back from QC. Only the Manager or the Owner can finish it.</p>
    <button type="button" className="btn btn-outline" style={{ marginTop: 12 }} onClick={onNew}>New {isBatch ? 'batch' : 'receipt'}</button>
  </div>
);

/** The entries that were taken back and not sent again, so that none is forgotten. */
export function BeingCorrected({ kind, list }) {
  const navigate = useNavigate();
  const { user } = useSession();
  if (!list.length) return null;
  return (
    <div className="card" id="being-corrected" style={{ marginBottom: 16 }}>
      <h3 className="card-title">Being corrected</h3>
      <p className="page-subtitle">Taken back from QC. {kind === 'production' ? 'These batches' : 'These receipts'} count nowhere until they are sent to QC again.</p>
      {list.map((x) => (
        <div key={x.id} className="cost-row">
          <span><strong>{x.no}</strong> · {x.line ? `${lineName(x.line)} · ` : ''}{x.what || '—'} · {formatDate(x.day)} · by {x.reopened_by}</span>
          {isManager(user) && <button type="button" className="btn btn-outline btn-sm" data-correct={x.id} onClick={() => navigate(addressOf(kind, x))}>Open</button>}
        </div>
      ))}
    </div>
  );
}
