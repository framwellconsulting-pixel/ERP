// Pieces the sales lists, windows and forms share.
import { useNavigate } from 'react-router';
import { GST_STATE_CODES } from '../../../shared/plant.js';
import { post, useAction } from '../api.js';
import { formatMt } from '../format.js';
import { Badge, Chips, EmptyRow, Field } from '../ui.jsx';

export const TERMS = [[0, 'Due on receipt'], [15, 'Net 15'], [30, 'Net 30'], [45, 'Net 45'], [60, 'Net 60']];
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'UPI', 'Cheque', 'Cash'];

const TONES = {
  document: {
    Dispatched: 'primary', Delivered: 'warning', Invoiced: 'success',
    Open: 'primary', Active: 'success', Paused: 'warning'
  },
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

export const Items = ({ items }) => items.map((it) => <div key={it.id}>{it.grade} · {formatMt(it.qty)} MT</div>);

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

// ---------- Bill to and ship to ----------

const sameBlock = (a, b) => Object.keys(a).every((field) => a[field] === b[field]);
export const shipsElsewhere = (doc) => !sameBlock(doc.bill_to, doc.ship_to);
/** What the form holds for a customer, challan or invoice. shipTo null: the same as bill to, also when that changes. */
export const addressesOf = (doc) => ({ billTo: doc.bill_to, shipTo: shipsElsewhere(doc) ? doc.ship_to : null });

function AddressFields({ id, value, onChange }) {
  const bind = (field) => ({ value: value[field], onChange: (e) => onChange({ ...value, [field]: e.target.value }) });
  return (
    <>
      <Field label="Name"><input type="text" id={`${id}-name`} maxLength={120} {...bind('name')} /></Field>
      <Field label="Address"><textarea id={`${id}-address`} rows={3} maxLength={300} placeholder="Building, street, area, PIN code" {...bind('address')} /></Field>
      <div className="form-grid-2">
        <Field label="City"><input type="text" id={`${id}-city`} maxLength={60} {...bind('city')} /></Field>
        <Field label="State"><select id={`${id}-state`} {...bind('state')}>{Object.keys(GST_STATE_CODES).map((x) => <option key={x}>{x}</option>)}</select></Field>
      </div>
      <Field label="GSTIN"><input type="text" id={`${id}-gstin`} maxLength={15} placeholder="Empty if unregistered" {...bind('gstin')} /></Field>
    </>
  );
}

/** Both blocks side by side. value: { billTo, shipTo }, see addressesOf. set gets what changed. */
export function BillShipFields({ value: { billTo, shipTo }, set }) {
  return (
    <div className="form-grid-2 address-blocks">
      <div>
        <h3 className="section-title">Bill to</h3>
        <AddressFields id="bill" value={billTo} onChange={(next) => set({ billTo: next })} />
        <p className="field-hint">The state here decides the GST.</p>
      </div>
      <div>
        <h3 className="section-title">Ship to</h3>
        <label className="check-row"><input type="checkbox" id="ship-same" checked={!shipTo} onChange={(e) => set({ shipTo: e.target.checked ? null : { ...billTo } })} /> Ship to is the same as bill to</label>
        {shipTo && <AddressFields id="ship" value={shipTo} onChange={(next) => set({ shipTo: next })} />}
      </div>
    </div>
  );
}
