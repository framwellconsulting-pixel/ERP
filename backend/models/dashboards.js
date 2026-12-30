// Dashboards people build themselves.
import { rows, row, run, transaction } from '../storage/db.js';
import { nowStamp } from './common.js';

export function getDashboards() {
  return rows('SELECT * FROM dashboards ORDER BY id').map((d) => {
    let widgets = [];
    try { widgets = JSON.parse(d.widgets) || []; } catch (_) { widgets = []; }
    return { ...d, widgets };
  });
}

export function saveDashboard(payload) {
  return transaction(() => {
    const name = String(payload.name || '').trim();
    if (!name) throw new Error('Give the dashboard a name.');
    if (name.length > 40) throw new Error('Keep the dashboard name to 40 characters or fewer.');
    if (name.toLowerCase() === 'overview') throw new Error('"Overview" is the built-in dashboard. Pick another name.');
    const clash = row('SELECT id FROM dashboards WHERE LOWER(name) = LOWER(?) AND id != ?', [name, Number(payload.id) || 0]);
    if (clash) throw new Error(`A dashboard named "${name}" already exists.`);
    // size = column span (1–4); h = row span on the 8px grid, 0 = auto-fit to content.
    const widgets = JSON.stringify((payload.widgets || []).map((w) => ({
      type: String(w.type),
      size: Math.min(4, Math.max(1, Number(w.size) || 1)),
      h: Math.min(150, Math.max(0, Math.round(Number(w.h) || 0)))
    })));
    if (payload.id) {
      if (!row('SELECT id FROM dashboards WHERE id = ?', [Number(payload.id)])) throw new Error('Dashboard not found.');
      run('UPDATE dashboards SET name = ?, widgets = ? WHERE id = ?', [name, widgets, Number(payload.id)]);
      return { id: Number(payload.id) };
    }
    run('INSERT INTO dashboards (name, widgets, is_default, created_by, created_at) VALUES (?,?,0,?,?)',
      [name, widgets, payload.createdBy || '', nowStamp()]);
    return { id: row('SELECT last_insert_rowid() AS id').id };
  });
}

export function deleteDashboard(id) {
  return transaction(() => {
    if (!row('SELECT 1 AS x FROM dashboards WHERE id = ?', [Number(id)])) throw new Error('This dashboard no longer exists.');
    run('DELETE FROM dashboards WHERE id = ?', [Number(id)]);
    return { ok: true };
  });
}

export function setDefaultDashboard(id) {
  return transaction(() => {
    run('UPDATE dashboards SET is_default = 0');
    if (id) run('UPDATE dashboards SET is_default = 1 WHERE id = ?', [Number(id)]);
    return { ok: true };
  });
}
