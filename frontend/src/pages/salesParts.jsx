// Pieces the sales lists, windows and forms share.
import { useNavigate } from 'react-router';
import { post, useAction } from '../api.js';
import { formatINR, formatMt } from '../format.js';
import { Badge, Chips, EmptyRow } from '../ui.jsx';

export const STATES = ['Maharashtra', 'Gujarat', 'Madhya Pradesh', 'Karnataka', 'Goa', 'Telangana', 'Rajasthan', 'Chhattisgarh', 'Andhra Pradesh', 'Delhi'];
export const TERMS = [[0, 'Due on receipt'], [15, 'Net 15'], [30, 'Net 30'], [45, 'Net 45'], [60, 'Net 60']];
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];

const TONES = {
  document: {
    Sent: 'primary', Accepted: 'success', Expired: 'warning', Converted: 'success', Dispatched: 'primary', Delivered: 'warning', Invoiced: 'success',
    Open: 'primary', Active: 'success', Paused: 'warning'
  },
  order: { Confirmed: 'primary', 'Partially invoiced': 'warning', Invoiced: 'success' },
  invoice: { 'Not billed': 'warning', Unpaid: 'primary', 'Partially paid': 'warning', Paid: 'success', Overdue: 'danger' }
};
export const Status = ({ kind = 'document', status }) => <Badge tone={TONES[kind][status]}>{status}</Badge>;

export const isOpenInvoice = (inv) => ['Unpaid', 'Partially paid'].includes(inv.status);
/** Issued, with goods on it that could come back (not only HCl and water). */
export const hasGoods = (inv) => inv.status !== 'Draft' && inv.qty_mt > 0;
/** Stock leaves the tank with the invoice only when its goods are not on a challan. */
export const issuedText = (inv) => (!inv.dc_id && inv.qty_mt > 0 ? 'Invoice issued and finished stock dispatched.' : 'Invoice issued.');
export const sum = (list, value) => list.reduce((s, x) => s + value(x), 0);
export const qtyOf = (docs) => sum(docs, (d) => sum(d.items, (it) => it.qty));
export const monthStart = (today) => `${today.slice(0, 8)}01`;

export const Items = ({ items, rates }) => items.map((it) => <div key={it.id}>{it.grade} · {formatMt(it.qty)} MT{rates && ` @ ${formatINR(it.rate)}`}</div>);

export const RowButton = ({ tone = 'outline', ...props }) => <button type="button" className={`btn btn-${tone} btn-sm`} {...props} />;

/** The filter the address asks for. filters: [[id, label], …], the first is the default. */
export const filterFrom = (params, filters) => (filters.some(([id]) => id === params.get('filter')) ? params.get('filter') : filters[0][0]);

/** A card with filter buttons and a table. heads: '#Total' is a column of numbers. */
export function List({ tab, filters, filter, heads, rows, empty, children }) {
  const navigate = useNavigate();
  return (
    <div className="card">
      {filters && <div className="list-toolbar"><Chips label="Filter" options={filters} active={filter} onSelect={(id) => navigate(`/sales/${tab}?filter=${id}`)} /></div>}
      <div className="table-wrap">
        <table>
          <thead><tr>{heads.map((h) => <th key={h} className={h.startsWith('#') ? 'num' : ''}>{h.replace(/^#/, '')}</th>)}</tr></thead>
          <tbody>{rows.length ? rows : <EmptyRow span={heads.length}>{empty}</EmptyRow>}</tbody>
        </table>
      </div>
      {children}
    </div>
  );
}

/** A button in a row that saves at once: send(address, body, message). message can be made from the answer. */
export function useSend(done) {
  const [busy, run] = useAction();
  const send = (address, body, message) => run(async () => {
    const result = await post(address, body);
    done(typeof message === 'function' ? message(result) : message);
  });
  return [busy, send];
}
