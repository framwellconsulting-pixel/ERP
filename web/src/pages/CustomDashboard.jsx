/*
 * A dashboard someone put together: an ordered list of widgets { type, size, h }.
 *  - Dragging a widget's bottom-right corner resizes it: the width snaps to columns, the height to 8px rows.
 *    A widget without a height (h = 0) fits its content; double-click the corner to go back to that.
 *  - "Edit layout": drag to reorder, move earlier or later, S/M/L/XL widths, remove. Every change is saved at once.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { del, post, useAction, useApi } from '../api.js';
import { clockTime, plural } from '../format.js';
import { useSession } from '../session.js';
import { Chips, ConfirmModal, Loaded, Modal, PageHeader, toast } from '../ui.jsx';
import DashboardTabs from './DashboardTabs.jsx';
import { BatchModal } from './plantParts.jsx';
import { WIDGETS } from './widgets.jsx';

const ROW_PX = 8; // must match .dash-grid grid-auto-rows
const GAP_PX = 14; // must match .dash-grid column-gap and .widget margin-bottom
const MIN_HEIGHT_PX = 96;
const SIZE_LABELS = { 1: 'S', 2: 'M', 3: 'L', 4: 'XL' };
const rowsFor = (px) => Math.max(1, Math.ceil((px + GAP_PX) / ROW_PX));

export default function CustomDashboard({ dash, dashboards }) {
  const navigate = useNavigate();
  const { memory } = useSession();
  const [editing, setEditingState] = useState(memory.editingDashboard === dash.id);
  const setEditing = (on) => { memory.editingDashboard = on ? dash.id : null; setEditingState(on); };
  const [open, setOpen] = useState(null); // 'add' | 'rename' | 'delete' | a batch id
  const [busy, run] = useAction();
  const q = useApi('/widgets', { live: !editing });

  // The change shows at once and is saved in the background, one after the other.
  const known = (list) => list.filter((w) => WIDGETS[w.type]);
  const [widgets, setWidgets] = useState(() => known(dash.widgets));
  useEffect(() => setWidgets(known(dash.widgets)), [dash]);
  const saving = useRef(Promise.resolve());
  const save = (next, message) => {
    setWidgets(next);
    saving.current = saving.current.then(() => post('/dashboards', { id: dash.id, name: dash.name, widgets: next })).then(
      () => { if (message) toast(message, 'success'); },
      (err) => { toast(err.message, 'error'); navigate(`/overview?d=${dash.id}`); }
    );
  };

  const makeDefault = () => run(async () => {
    await post('/dashboards/default', { id: dash.id });
    toast(`"${dash.name}" now opens first.`, 'success');
    navigate(`/overview?d=${dash.id}`);
  });
  const remove = () => run(async () => {
    await del(`/dashboards/${dash.id}`);
    setEditing(false);
    toast('Dashboard deleted.', 'success');
    navigate('/overview?d=overview');
  });

  const close = () => setOpen(null);
  const addButton = <button type="button" className="btn btn-soft btn-sm" id="cd-add" onClick={() => setOpen('add')}>+ Add widget</button>;
  return (
    <Loaded q={q}>
      {(data) => (
        <>
          <DashboardTabs dashboards={dashboards} current={dash.id} />
          <PageHeader title={dash.name} subtitle={`Custom dashboard · ${plural(widgets.length, 'widget')} · live · updated ${clockTime(q.at)}`}>
            {editing ? (
              <>
                <button type="button" className="btn btn-outline btn-sm" id="cd-rename" onClick={() => setOpen('rename')}>Rename</button>
                <button type="button" className="btn btn-outline btn-sm" id="cd-default" disabled={busy || Boolean(dash.is_default)} onClick={makeDefault}>{dash.is_default ? '★ Opens first' : 'Set as default'}</button>
                <button type="button" className="btn btn-ghost btn-sm danger-text" id="cd-delete" onClick={() => setOpen('delete')}>Delete</button>
                {addButton}
                <button type="button" className="btn btn-primary btn-sm" id="cd-done" onClick={() => setEditing(false)}>Done</button>
              </>
            ) : (
              <>
                {addButton}
                <button type="button" className="btn btn-outline btn-sm" id="cd-edit" onClick={() => setEditing(true)}>Edit layout</button>
              </>
            )}
          </PageHeader>
          {editing && <div className="edit-banner">Editing layout. Drag widgets to reorder, or use the arrows. Drag a widget’s bottom-right corner to resize; double-click the corner to auto-fit. Changes save as you go.</div>}
          {widgets.length ? <Grid widgets={widgets} data={data} editing={editing} save={save} openBatch={setOpen} /> : (
            <div className="card empty-dash">
              <h3>This dashboard is empty</h3>
              <p className="page-subtitle">Add KPIs, charts and tables from sales, purchases, production and inventory.</p>
              <button type="button" className="btn btn-primary" id="cd-add-empty" onClick={() => setOpen('add')}>+ Add widgets</button>
            </div>
          )}

          {open === 'add' && <WidgetPicker dash={dash} widgets={widgets} save={save} onClose={close} />}
          {open === 'rename' && <Rename dash={dash} widgets={widgets} onClose={close} />}
          {open === 'delete' && (
            <ConfirmModal
              title={`Delete "${dash.name}"?`} text="The dashboard layout is removed. No plant, purchase or sales data is affected."
              no="Keep dashboard" yes="Delete dashboard" busy={busy} onNo={close} onYes={remove}
            />
          )}
          {typeof open === 'number' && <BatchModal id={open} onClose={close} />}
        </>
      )}
    </Loaded>
  );
}

// ---------- The grid ----------

// Widgets without a height take exactly as many rows as their content needs.
function fitToContent(grid) {
  const autos = [...grid.querySelectorAll('.widget:not([data-h]):not(.resizing)')];
  autos.forEach((el) => { el.style.gridRow = 'span 60'; el.classList.add('measuring'); });
  const heights = autos.map((el) => el.offsetHeight);
  autos.forEach((el, i) => {
    el.classList.remove('measuring');
    el.style.gridRow = `span ${rowsFor(Math.max(heights[i], MIN_HEIGHT_PX))}`;
  });
}

function Grid({ widgets, data, editing, save, openBatch }) {
  const gridRef = useRef(null);
  const [resize, setResize] = useState(null); // { i, size, h, rows, label } while a corner is dragged
  const dragFrom = useRef(null);
  const [dropOn, setDropOn] = useState(null);

  useLayoutEffect(() => { fitToContent(gridRef.current); });
  useEffect(() => {
    let timer;
    const onResize = () => { clearTimeout(timer); timer = setTimeout(() => fitToContent(gridRef.current), 120); };
    window.addEventListener('resize', onResize);
    return () => { clearTimeout(timer); window.removeEventListener('resize', onResize); };
  }, []);

  const change = (i, part, message) => save(widgets.map((w, n) => (n === i ? { ...w, ...part } : w)), message);
  const move = (from, to) => {
    const next = [...widgets];
    next.splice(to, 0, ...next.splice(from, 1));
    save(next);
  };

  const startResize = (e, i) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const el = handle.closest('.widget');
    const grid = gridRef.current;
    const saved = widgets[i];
    handle.setPointerCapture(e.pointerId);
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const colW = (grid.clientWidth - GAP_PX * (cols - 1)) / cols;
    const start = { x: e.clientX, y: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
    // The height is stored only when the corner is dragged up or down; otherwise it keeps fitting the content.
    let now = { i, size: Math.min(saved.size, cols), h: saved.h, rows: saved.h || rowsFor(start.h), label: '' };
    setResize(now);

    const onMove = (ev) => {
      const width = Math.max(colW * 0.5, start.w + (ev.clientX - start.x));
      const height = Math.max(MIN_HEIGHT_PX, start.h + (ev.clientY - start.y));
      const size = Math.min(cols, Math.max(1, Math.round((width + GAP_PX) / (colW + GAP_PX))));
      const h = Math.abs(ev.clientY - start.y) < ROW_PX ? saved.h : rowsFor(height);
      now = { i, size, h, rows: h || rowsFor(start.h), label: `${plural(size, 'col')} × ${h ? `${Math.round(h * ROW_PX - GAP_PX)}px` : 'auto'}` };
      setResize(now);
    };
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      setResize(null);
      // Keep the stored width when the screen shows fewer columns than the widget's saved size.
      const size = now.size === Math.min(saved.size, cols) ? saved.size : now.size;
      if (size !== saved.size || now.h !== saved.h) change(i, { size, h: now.h });
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  };

  const dragging = (i) => (editing ? {
    draggable: true,
    onDragStart: (e) => {
      if (resize) { e.preventDefault(); return; }
      dragFrom.current = i;
      e.currentTarget.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    },
    onDragEnd: (e) => { e.currentTarget.classList.remove('dragging'); dragFrom.current = null; setDropOn(null); },
    onDragOver: (e) => { if (dragFrom.current !== null) { e.preventDefault(); if (dropOn !== i) setDropOn(i); } },
    onDrop: (e) => {
      e.preventDefault();
      const from = dragFrom.current;
      dragFrom.current = null;
      setDropOn(null);
      if (from !== null && from !== i) move(from, i);
    }
  } : {});

  return (
    <div className={`dash-grid ${editing ? 'editing' : ''} ${resize ? 'is-resizing' : ''}`} id="cd-grid" ref={gridRef}>
      {widgets.map((w, i) => {
        const def = WIDGETS[w.type];
        const active = resize?.i === i ? resize : null;
        const rows = active ? active.rows : w.h;
        let content;
        try {
          content = def.render(data, openBatch);
        } catch (err) {
          console.error('Widget failed:', w.type, err);
          content = <p className="form-error">{def.title} could not load: {err.message}</p>;
        }
        return (
          <section
            key={`${i}-${w.type}`} aria-label={def.title} data-widx={i} data-h={w.h || undefined} style={rows ? { gridRow: `span ${rows}` } : undefined}
            className={`card widget span-${active ? active.size : w.size} ${active ? 'resizing' : ''} ${dropOn === i ? 'drop-target' : ''}`} {...dragging(i)}
          >
            {editing && (
              <div className="widget-tools">
                <span className="drag-handle" title="Drag to reorder" aria-hidden="true">⠿</span>
                <span className="widget-tools-name">{def.title}</span>
                <div className="size-picker" role="group" aria-label="Widget width">
                  {[1, 2, 3, 4].map((s) => <button key={s} type="button" className={w.size === s ? 'active' : ''} data-size={s} aria-pressed={w.size === s} onClick={() => change(i, { size: s })}>{SIZE_LABELS[s]}</button>)}
                </div>
                <button type="button" className="icon-btn sm" data-move="-1" disabled={i === 0} aria-label="Move earlier" onClick={() => move(i, i - 1)}>◀</button>
                <button type="button" className="icon-btn sm" data-move="1" disabled={i === widgets.length - 1} aria-label="Move later" onClick={() => move(i, i + 1)}>▶</button>
                {w.h ? <button type="button" className="icon-btn sm" data-fit title="Auto-fit height" aria-label="Auto-fit height" onClick={() => change(i, { h: 0 })}>↕</button> : null}
                <button type="button" className="icon-btn sm danger" data-remove aria-label="Remove widget" onClick={() => save(widgets.filter((_, n) => n !== i), `${def.title} removed.`)}>✕</button>
              </div>
            )}
            <div className="widget-body">{content}</div>
            <span
              className="resize-handle" draggable={false} title="Drag to resize · double-click to auto-fit" aria-hidden="true"
              onPointerDown={(e) => startResize(e, i)}
              onDoubleClick={(e) => { e.stopPropagation(); if (w.h) change(i, { h: 0 }, 'Height set to auto-fit.'); }}
            />
            <span className="resize-badge" aria-hidden="true">{active?.label}</span>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Windows ----------

function Rename({ dash, widgets, onClose }) {
  const navigate = useNavigate();
  const [name, setName] = useState(dash.name);
  const [error, setError] = useState('');
  const [busy, run] = useAction({ onError: (err) => setError(err.message) });
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      await post('/dashboards', { id: dash.id, name, widgets });
      onClose();
      navigate(`/overview?d=${dash.id}`);
    });
  };
  return (
    <Modal title="Rename dashboard" onClose={onClose}>
      <form id="rn-form" onSubmit={save}>
        <div className="form-group">
          <label htmlFor="rn-name">Dashboard name</label>
          <input type="text" id="rn-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {error && <div className="form-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>Save name</button>
        </div>
      </form>
    </Modal>
  );
}

const CATEGORIES = [['all', 'All'], ...['Sales', 'Purchases', 'Production', 'Inventory'].map((c) => [c, c])];

function WidgetPicker({ dash, widgets, save, onClose }) {
  const [category, setCategory] = useState('all');
  const [picked, setPicked] = useState([]);
  const toggle = (type) => setPicked(picked.includes(type) ? picked.filter((t) => t !== type) : [...picked, type]);
  const add = () => {
    const types = Object.keys(WIDGETS).filter((type) => picked.includes(type));
    save([...widgets, ...types.map((type) => ({ type, size: WIDGETS[type].size, h: 0 }))], `${plural(types.length, 'widget')} added.`);
    onClose();
  };
  return (
    <Modal title={`Add widgets to "${dash.name}"`} wide onClose={onClose}>
      <div style={{ marginBottom: 14 }}><Chips label="Widget category" options={CATEGORIES} active={category} onSelect={setCategory} /></div>
      <div className="widget-lib">
        {Object.entries(WIDGETS).filter(([, w]) => category === 'all' || w.category === category).map(([type, w]) => (
          <label key={type} className="lib-card">
            <input type="checkbox" value={type} checked={picked.includes(type)} onChange={() => toggle(type)} />
            <span>
              <strong>{w.title}</strong>
              <small>{w.desc}</small>
              <small className="lib-meta">{w.category} · {SIZE_LABELS[w.size]}{widgets.some((x) => x.type === type) && ' · already on dashboard'}</small>
            </span>
          </label>
        ))}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" id="wl-add" disabled={!picked.length} onClick={add}>{picked.length ? `Add ${plural(picked.length, 'widget')}` : 'Add widgets'}</button>
      </div>
    </Modal>
  );
}
