// The parts every screen is built from.
import { Children, Component, cloneElement, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { clockTime } from './format.js';
import { showToastsWith, toast, useAction } from './action.js';

export { toast };

// ---------- Messages at the bottom of the screen ----------

export function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    showToastsWith((item) => {
      setList((l) => [...l, item]);
      setTimeout(() => setList((l) => l.filter((t) => t.id !== item.id)), item.type === 'error' ? 8000 : 3400);
    });
    return () => showToastsWith(() => {});
  }, []);
  return <div id="toast-container" className="toast-container" role="status">{list.map((t) => <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>)}</div>;
}

// ---------- Pop-up window ----------

export function Modal({ title, wide, onClose, children }) {
  // Close on a click outside the window, but not when a text selection that began inside it ends there.
  const pressedOutside = useRef(false);
  const titleId = useId();
  // Close when the page behind it changes, for example with the browser's Back button.
  const { key } = useLocation();
  const openedAt = useRef(key);
  useEffect(() => { if (key !== openedAt.current) onClose(); }, [key, onClose]);
  return createPortal(
    <div
      id="modal-backdrop"
      className="modal-backdrop"
      onPointerDown={(e) => { pressedOutside.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressedOutside.current && e.target === e.currentTarget) onClose(); }}
    >
      <div className={`modal-dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        <div id="modal-body" className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/** A window with a form. onSave does the saving; what the server refuses is shown in the window, or as a message at the bottom. */
export function FormModal({ id, title, wide, submit, cancel = 'Cancel', toastErrors, onSave, onClose, children }) {
  const [error, setError] = useState('');
  const [busy, run] = useAction({ onError: (err) => (toastErrors ? toast(err.message, 'error') : setError(err.message)) });
  return (
    <Modal title={title} wide={wide} onClose={onClose}>
      <form id={id} onSubmit={(e) => { e.preventDefault(); setError(''); run(onSave); }}>
        {children}
        {error && <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>{cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{submit}</button>
        </div>
      </form>
    </Modal>
  );
}

/** The values of a form. bind('name') joins an input to one of them. */
export function useForm(initial) {
  const [form, setForm] = useState(initial);
  const set = (change) => setForm((f) => ({ ...f, ...change }));
  return { form, set, bind: (name) => ({ value: form[name], onChange: (e) => set({ [name]: e.target.value }) }) };
}

/** Asks before something that cannot be undone. */
export function ConfirmModal({ title, text, no, yes, busy, onNo, onYes }) {
  return (
    <Modal title={title} onClose={onNo}>
      <p>{text}</p>
      <div className="modal-actions">
        <button type="button" className="btn btn-outline" onClick={onNo}>{no}</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={onYes}>{yes}</button>
      </div>
    </Modal>
  );
}

// ---------- Page parts ----------

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h2>{title}</h2>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      {children && <div className="header-controls">{children}</div>}
    </div>
  );
}

/** Underlined module tabs. tabs: [{ id, label, count? }] */
export function SubTabs({ tabs, active, onSelect }) {
  return (
    <div className="subtabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" data-subtab={t.id} className={`subtab ${t.id === active ? 'active' : ''}`} aria-selected={t.id === active} onClick={() => onSelect(t.id)}>
          {t.label}{t.count ? <> <span className="subtab-count">{t.count}</span></> : null}
        </button>
      ))}
    </div>
  );
}

/** Filter buttons above a list. options: [[id, label], …] */
export function Chips({ label, options, active, onSelect }) {
  return (
    <div className="chip-group" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" data-chip={id} className={`chip ${active === id ? 'active' : ''}`} aria-pressed={active === id} onClick={() => onSelect(id)}>{text}</button>
      ))}
    </div>
  );
}

export function Kpi({ label, value, meta, tone = '' }) {
  return (
    <div className="card">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${tone}`}>{value}</div>
      <div className="kpi-meta">{meta}</div>
    </div>
  );
}

export const Badge = ({ tone = 'neutral', children }) => <span className={`badge badge-${tone}`}>{children}</span>;

/** A label joined to the one input inside it. */
export function Field({ label, req, hint, style, children }) {
  const id = useId();
  const input = Children.only(children);
  return (
    <div className="form-group" style={style}>
      <label htmlFor={input.props.id || id} className={req ? 'req' : undefined}>{label}</label>
      {cloneElement(input, { id: input.props.id || id })}
      {hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}

export function DetailGrid({ items }) {
  return (
    <dl className="detail-grid">
      {items.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export const percentOf = (tank) => Math.min(100, Math.round((tank.current_mt / tank.capacity_mt) * 100));

export function Progress({ pct, className = '', thin }) {
  return <div className={`progress-track ${thin ? 'thin' : ''}`}><div className={`progress-fill ${className}`} style={{ width: `${pct}%` }} /></div>;
}

export const EmptyRow = ({ span, children }) => <tr><td colSpan={span} className="empty-cell">{children}</td></tr>;

// ---------- Loading and faults ----------

/** Shows a page once its data is there. q comes from useApi(). */
export function Loaded({ q, children }) {
  if (q.data) {
    return (
      <>
        {q.error && <div className="kept-entry" role="status"><span>This could not be refreshed. You see it as it was at {clockTime(q.at)}.</span><button type="button" className="btn btn-outline btn-sm" onClick={q.reload}>Refresh</button></div>}
        {children(q.data)}
      </>
    );
  }
  if (q.error) return <div className="card"><h3>This page could not be loaded</h3><p className="form-error">{q.error.message}</p><button type="button" className="btn btn-outline" onClick={q.reload}>Try again</button></div>;
  return <p className="page-subtitle" role="status">Loading…</p>;
}

/** A fault in one page shows a message there and leaves the menu working. */
export class PageFault extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidUpdate(before) {
    if (this.state.error && before.path !== this.props.path) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    // A part of the program that could not be fetched: no connection, or the ERP was updated while this page was open.
    const notLoaded = /dynamically imported|importing a module|preload/i.test(this.state.error.message);
    return (
      <div className="card">
        <h3>{notLoaded ? 'This page could not be loaded' : 'This page has a fault'}</h3>
        <p className="form-error">{notLoaded ? 'Check the connection, then load the page again.' : this.state.error.message}</p>
        <button type="button" className="btn btn-outline" onClick={() => window.location.reload()}>Load the page again</button>
      </div>
    );
  }
}
