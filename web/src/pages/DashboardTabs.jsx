// The dashboard switcher above every dashboard, and the "New dashboard" window.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { post, useAction } from '../api.js';
import { useSession } from '../session.js';
import { Modal, toast } from '../ui.jsx';

const TEMPLATES = {
  blank: { label: 'Blank', desc: 'Start empty and add widgets yourself.', widgets: [] },
  sales: {
    label: 'Sales & receivables', desc: 'Invoicing, collections and top customers.',
    widgets: [['kpi-month-sales', 1], ['kpi-receivables', 1], ['kpi-overdue', 1], ['kpi-open-orders', 1], ['chart-sales-product', 2], ['chart-aging', 2], ['table-invoices', 2], ['table-customers', 2]]
  },
  purchasing: {
    label: 'Purchasing & stock', desc: 'Open POs, spend, receipts and tank levels.',
    widgets: [['kpi-open-pos', 1], ['kpi-bitumen', 1], ['list-inventory', 1], ['list-alerts', 1], ['chart-spend', 2], ['table-open-pos', 2], ['table-grns', 4]]
  },
  production: {
    label: 'Plant production', desc: 'Lines, output trend and batch tracking.',
    widgets: [['kpi-produced', 1], ['kpi-bitumen', 1], ['kpi-dispatched', 1], ['list-alerts', 1], ['line-status', 2], ['chart-production', 2], ['table-batches', 4]]
  }
};

export default function DashboardTabs({ dashboards, current }) {
  const navigate = useNavigate();
  const { memory } = useSession();
  const [adding, setAdding] = useState(false);
  const open = (id) => {
    if (id !== current) memory.editingDashboard = null;
    navigate(`/overview?d=${id}`);
  };
  const tab = (id, name, isDefault) => (
    <button key={id} type="button" className={`dash-tab ${id === current ? 'active' : ''}`} data-dash={id} aria-current={id === current ? 'page' : undefined} onClick={() => open(id)}>
      {name}{isDefault && <> <span className="default-star" title="Opens first">★</span></>}
    </button>
  );
  return (
    <div className="dash-switcher">
      <div className="dash-tabs">
        {tab('overview', 'Overview', !dashboards.some((d) => d.is_default))}
        {dashboards.map((d) => tab(d.id, d.name, Boolean(d.is_default)))}
      </div>
      <button type="button" className="btn btn-soft btn-sm" id="dash-new" onClick={() => setAdding(true)}>+ New dashboard</button>
      {adding && <NewDashboard onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewDashboard({ onClose }) {
  const navigate = useNavigate();
  const { memory } = useSession();
  const [template, setTemplate] = useState('sales');
  const [typedName, setTypedName] = useState(null); // null: follow the template
  const [error, setError] = useState('');
  const [busy, run] = useAction({ onError: (err) => setError(err.message) });
  const name = typedName ?? (template === 'blank' ? '' : TEMPLATES[template].label);

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const widgets = TEMPLATES[template].widgets.map(([type, size]) => ({ type, size }));
      const { id } = await post('/dashboards', { name, widgets });
      memory.editingDashboard = widgets.length ? null : id;
      toast('Dashboard created. Use Edit layout to arrange widgets.', 'success');
      onClose();
      navigate(`/overview?d=${id}`);
    });
  };

  return (
    <Modal title="New dashboard" onClose={onClose}>
      <form id="nd-form" onSubmit={save}>
        <div className="form-group">
          <label htmlFor="nd-name">Dashboard name</label>
          <input type="text" id="nd-name" maxLength={40} autoFocus placeholder="e.g. Monday sales review" value={name} onChange={(e) => setTypedName(e.target.value)} />
        </div>
        <div className="form-group" style={{ marginTop: 14 }} role="group" aria-label="Start from">
          <label>Start from</label>
          <div className="template-grid">
            {Object.entries(TEMPLATES).map(([id, t]) => (
              <label key={id} className="template-card">
                <input type="radio" name="nd-template" value={id} checked={template === id} onChange={() => setTemplate(id)} />
                <span><strong>{t.label}</strong><small>{t.desc}</small><small className="page-subtitle">{t.widgets.length} widgets</small></span>
              </label>
            ))}
          </div>
        </div>
        {error && <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Create dashboard</button>
        </div>
      </form>
    </Modal>
  );
}
