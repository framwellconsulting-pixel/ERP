import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, DB_KEY, plantDate } from './helpers/testEnv.mjs';

async function initializedEnv(storage) {
  const env = createTestEnv(storage);
  await env.DB.init();
  return env;
}

const snapshotOf = (env) => JSON.parse(Buffer.from(env.storage.get(DB_KEY), 'base64').toString('utf8'));
const saveSnapshot = (env, snap) => env.storage.set(DB_KEY, Buffer.from(JSON.stringify(snap)).toString('base64'));
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''}: expected ${expected}, got ${actual}`);
const todayIso = () => plantDate();

test('raw material tanks hold exactly their QC-accepted lots', async () => {
  const { tables } = snapshotOf(await initializedEnv());
  tables.tanks.filter((t) => ['bitumen', 'chemical', 'polymer'].includes(t.category)).forEach((t) => {
    const lots = tables.raw_material_lots.filter((l) => l.tank_id === t.id && l.qc_status === 'Accepted');
    near(t.current_mt, lots.reduce((s, l) => s + (l.unit === 'MT' ? l.remaining_qty : l.remaining_qty / 1000), 0), t.name);
  });
});

test('finished tanks hold what QC passed minus what was dispatched', async () => {
  const { tables } = snapshotOf(await initializedEnv());
  const category = Object.fromEntries(tables.products.map((p) => [p.id, p.tank_category]));
  ['finished_emulsion', 'finished_pmb'].forEach((cat) => {
    const tankIds = tables.tanks.filter((t) => t.category === cat).map((t) => t.id);
    const produced = tables.production_batches.filter((b) => b.status === 'Done' && tankIds.includes(b.output_tank_id))
      .reduce((s, b) => s + b.finished_qty_mt, 0);
    const shipped = tables.dc_items.filter((i) => category[i.product_id] === cat
      && ['Dispatched', 'Delivered', 'Invoiced'].includes(tables.delivery_challans.find((d) => d.id === i.dc_id).status))
      .reduce((s, i) => s + i.qty, 0);
    const invoicedDirect = tables.invoice_items.filter((i) => {
      const inv = tables.invoices.find((x) => x.id === i.invoice_id);
      return category[i.product_id] === cat && inv.status !== 'Draft' && !inv.dc_id;
    }).reduce((s, i) => s + i.qty, 0);
    const current = tables.tanks.filter((t) => t.category === cat).reduce((s, t) => s + t.current_mt, 0);
    near(current, produced - shipped - invoicedDirect, cat);
    assert.ok(current > 0, `${cat} has stock`);
  });
});

test('receivables equal invoices less payments, and nothing is dated in the future', async () => {
  const { tables } = snapshotOf(await initializedEnv());
  tables.invoices.forEach((inv) => {
    const paid = tables.payments.filter((p) => p.invoice_id === inv.id).reduce((s, p) => s + p.amount, 0);
    near(inv.amount_paid, paid, inv.invoice_no);
  });
  const now = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ');
  const stamps = [
    ['production_batches', 'created_at'], ['goods_receipts', 'created_at'], ['qc_requests', 'requested_at'], ['qc_requests', 'decided_at'],
    ['invoices', 'invoice_date'], ['payments', 'payment_date'], ['delivery_challans', 'dc_date'], ['purchase_orders', 'created_at']
  ];
  stamps.forEach(([table, col]) => {
    const future = tables[table].filter((r) => r[col] && r[col] > now.slice(0, r[col].length));
    assert.equal(future.length, 0, `${table}.${col} has ${future.length} future dates`);
  });
});

test('the 30-day trend is built from the batches: output QC passed and bitumen used', async () => {
  const { DB } = await initializedEnv();
  const { metrics, batches } = DB.getDashboardData('30days');
  metrics.forEach((m) => {
    const day = batches.filter((b) => b.created_at.slice(0, 10) === m.metric_date);
    near(m.production_mt, Math.round(day.filter((b) => b.status === 'Done').reduce((s, b) => s + b.finished_qty_mt, 0) * 100) / 100, `production ${m.metric_date}`);
    near(m.bitumen_consumed_mt, Math.round(day.reduce((s, b) => s + b.bitumen_qty_mt, 0) * 100) / 100, `bitumen ${m.metric_date}`);
  });
  assert.ok(metrics.filter((m) => m.production_mt > 0).length >= 28, 'the plant ran on most days');
});

test('the overview counts only QC-passed output and shows what is still awaiting QC', async () => {
  const env = createTestEnv();
  env.localStorage.setItem('petrochem_erp_session_v1', JSON.stringify({ name: 'V. Deshmukh', role: 'Manager', email: 'manager@petrochem.in' }));
  await env.docListeners.DOMContentLoaded[0]();
  const main = env.document.getElementById('main-content');
  await env.App.navigate('dashboard');

  const { filteredBatches } = env.DB.getDashboardData('today');
  const out = (line) => filteredBatches.filter((b) => b.line === line && b.status === 'Done').reduce((s, b) => s + b.finished_qty_mt, 0);
  assert.ok(main.innerHTML.includes(`${env.App.formatNum(out('Line 1'), 1)} / ${env.App.formatNum(out('Line 2'), 1)} MT`), 'produced today = QC passed');
  const waiting = filteredBatches.filter((b) => b.status === 'Under QC').reduce((s, b) => s + b.finished_qty_mt, 0);
  if (waiting > 0) assert.ok(main.innerHTML.includes(`${env.App.formatNum(waiting, 1)} MT awaiting QC`));
  // The table shows the selected range only (today), not the whole history.
  assert.equal((main.innerHTML.match(/data-batch-id=/g) || []).length, filteredBatches.length);
});

test('an untouched demo from an earlier day is rebuilt for today; a demo someone changed is kept', async () => {
  const env = await initializedEnv();
  const yesterday = Number(plantDate(-1).replace(/-/g, ''));
  const today = Number(todayIso().replace(/-/g, ''));

  // Untouched, saved yesterday: rebuilt.
  let snap = snapshotOf(env);
  snap.tables.summary_stats.find((s) => s.key === 'seed_date').value = yesterday;
  snap.tables.customers.push({ ...snap.tables.customers[0], id: 99, name: 'Marker customer' });
  saveSnapshot(env, snap);
  let reloaded = await initializedEnv(env.storage);
  assert.equal(reloaded.DB.getDashboardData('today').stats.seed_date, today);
  assert.ok(!reloaded.DB.getSalesContext().customers.some((c) => c.name === 'Marker customer'));

  // Changed by someone, saved yesterday: kept as it is.
  reloaded.DB.saveCustomer({ name: 'Kept customer', state: 'Maharashtra' });
  snap = snapshotOf(reloaded);
  assert.equal(snap.tables.summary_stats.find((s) => s.key === 'user_changes').value, 1);
  snap.tables.summary_stats.find((s) => s.key === 'seed_date').value = yesterday;
  saveSnapshot(reloaded, snap);
  reloaded = await initializedEnv(reloaded.storage);
  assert.ok(reloaded.DB.getSalesContext().customers.some((c) => c.name === 'Kept customer'));
  assert.equal(reloaded.DB.getDashboardData('today').stats.seed_date, yesterday);
});

test('the old fixed-date demo saved by earlier versions is dropped', async () => {
  const store = new Map([['petrochem_erp_db_v1', 'old-demo']]);
  const env = await initializedEnv(store);
  assert.equal(env.localStorage.getItem('petrochem_erp_db_v1'), null);
  assert.ok(env.localStorage.getItem(DB_KEY));
});
