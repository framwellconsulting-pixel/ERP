// The diesel log: litres received and used, one month at a time.
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { del, post, url, useAction, useApi } from '../api.js';
import { formatDate, formatNum, litres, num } from '../format.js';
import { useSession } from '../session.js';
import { Badge, ConfirmModal, EmptyRow, Field, Kpi, Loaded, PageHeader, toast, useForm } from '../ui.jsx';
import { dieselNote } from './plantParts.jsx';

const monthName = (month) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default function Diesel() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const q = useApi(url('/diesel', { month: params.get('month') }));
  const [removing, setRemoving] = useState(null);
  const [busy, run] = useAction();
  const mayDelete = user.role === 'Manager';

  const remove = () => run(async () => {
    try {
      await del(`/diesel/${removing.id}`);
      toast('Entry deleted.', 'success');
      q.reload();
    } finally {
      setRemoving(null);
    }
  });

  return (
    <Loaded q={q}>
      {(d) => (
        <>
          <PageHeader title="Diesel" subtitle="Every litre received and used. The stock is worked out from this log.">
            <select id="diesel-month" aria-label="Month" value={d.month} onChange={(e) => navigate(`/diesel?month=${e.target.value}`)}>
              {d.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
            </select>
          </PageHeader>
          <div className="grid-4">
            <Kpi label="In stock now" value={litres(d.summary.stock)} meta={dieselNote(d.summary)} />
            <Kpi label={`Opening · ${monthName(d.month)}`} value={litres(d.opening)} meta="carried over from the month before" />
            <Kpi label="Received in the month" value={litres(d.received)} meta={`${d.entries.filter((e) => e.kind === 'Received').length} deliveries`} />
            <Kpi label="Used in the month" value={litres(d.used)} meta={`Closing ${litres(d.closing)}`} />
          </div>
          <EntryForm today={d.today} onSaved={q.reload} />
          <div className="card">
            <h3 className="card-title">Log · {monthName(d.month)}</h3>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Date</th><th>Entry</th><th>Used for / supplier</th><th className="num">Litres</th><th>Entered by</th>{mayDelete && <th />}</tr></thead>
                <tbody>
                  {d.entries.map((e) => (
                    <tr key={e.id}>
                      <td>{formatDate(e.log_date)}</td>
                      <td><Badge tone={e.kind === 'Received' ? 'success' : 'neutral'}>{e.kind}</Badge></td>
                      <td>{e.details}</td>
                      <td className="num"><strong>{e.kind === 'Received' ? '+' : '−'} {formatNum(e.litres, e.litres % 1 ? 2 : 0)}</strong></td>
                      <td>{e.entered_by || '—'}</td>
                      {mayDelete && <td className="row-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(e)}>Delete</button></td>}
                    </tr>
                  ))}
                  {!d.entries.length && <EmptyRow span={mayDelete ? 6 : 5}>No diesel entries in {monthName(d.month)}.</EmptyRow>}
                </tbody>
              </table>
            </div>
          </div>
          {removing && (
            <ConfirmModal
              title="Delete this entry?" text={`${removing.kind} ${litres(removing.litres)} on ${formatDate(removing.log_date)} (${removing.details}). The stock is worked out again without it.`}
              no="Keep entry" yes="Delete entry" busy={busy} onNo={() => setRemoving(null)} onYes={remove}
            />
          )}
        </>
      )}
    </Loaded>
  );
}

function EntryForm({ today, onSaved }) {
  const { form, set, bind } = useForm({ kind: 'Used', litres: '', date: today, details: '' });
  const [error, setError] = useState('');
  const [busy, run] = useAction({ onError: (err) => setError(err.message) });
  const used = form.kind === 'Used';
  const save = (e) => {
    e.preventDefault();
    setError('');
    run(async () => {
      const { stock } = await post('/diesel', { ...form, litres: num(form.litres), details: form.details.trim() });
      toast(`Diesel entry saved. ${litres(stock)} in stock.`, 'success');
      set({ litres: '', details: '' });
      onSaved();
    });
  };
  return (
    <form id="diesel-form" className="card" noValidate onSubmit={save}>
      <h3 className="card-title">New entry</h3>
      <div className="diesel-entry">
        <Field label="Entry"><select id="dz-kind" {...bind('kind')}><option value="Used">Used</option><option value="Received">Received</option></select></Field>
        <Field label="Date"><input type="date" id="dz-date" max={today} {...bind('date')} /></Field>
        <Field label="Litres"><input type="number" id="dz-litres" min="0" step="0.01" placeholder="0" {...bind('litres')} /></Field>
        <Field label={used ? 'Used for' : 'Supplier / bill no.'}><input type="text" id="dz-details" maxLength={120} placeholder={used ? 'e.g. generator, wheel loader' : 'e.g. HP Fuels, bill 2210'} {...bind('details')} /></Field>
        <button type="submit" className="btn btn-primary" disabled={busy}>Save entry</button>
      </div>
      {error && <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
    </form>
  );
}
