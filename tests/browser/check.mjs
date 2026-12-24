// Quick check of the real app in Chrome: every page for every role, and the forms people use daily.
//   npm run test:browser                       (builds first)
//   node tests/browser/check.mjs C:/shots      (also saves screenshots in that folder)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './harness.mjs';

const shots = process.argv[2];
const report = path.join(os.tmpdir(), 'erp-qc-report.txt');
fs.writeFileSync(report, 'lab report');
const MAIN = `document.querySelector('#main-content')`;
const MODAL = `document.querySelector('#modal-body')`;
const modalClosed = `document.querySelector('#modal-backdrop').classList.contains('hidden')`;
const SALES_TABS = ['customers', 'quotes', 'subscriptions', 'orders', 'challans', 'invoices', 'returns', 'payments', 'credits'];
const go = (p, route, params = {}) => p.ev(`App.navigate('${route}', ${JSON.stringify(params)})`);
const shot = async (p, name) => { if (shots) await p.shot(path.join(shots, `${name}.png`)); };
const menu = (p) => p.ev(`[...document.querySelectorAll('.nav-item')].filter((b) => b.offsetParent).map((b) => b.dataset.route)`);
const noErrors = (p) => assert.deepEqual(p.errors, [], 'console errors');

const b = await launch();
const checks = {
  async 'Manager: every page opens, on a computer and on a phone'() {
    const p = await b.login('Manager');
    assert.deepEqual(await menu(p), ['dashboard', 'production-batch', 'purchases', 'qc', 'sales']);
    const pages = [['dashboard'], ['production-batch'], ['purchases', { tab: 'grn' }], ['purchases', { tab: 'bom' }], ['purchases', { tab: 'orders' }],
      ['qc', { tab: 'purchase' }], ['qc', { tab: 'production', filter: 'all' }], ['inventory'],
      ...SALES_TABS.map((tab) => ['sales', { tab }]), ...['quote', 'order', 'challan', 'invoice'].map((k) => ['sales', { tab: `${k}s`, mode: `new-${k}` }])];
    for (const [width, height] of [[1360, 900], [390, 844]]) {
      await p.size(width, height);
      for (const [route, params] of pages) {
        await go(p, route, params);
        const name = `${route}-${params?.mode || params?.tab || ''}-${width}`;
        assert.ok((await p.ev(`${MAIN}.innerText.length`)) > 100, `${name} is empty`);
        assert.ok(!/undefined|NaN|\[object/.test(await p.ev(`${MAIN}.innerText`)), `${name} shows a broken value`);
        const over = await p.ev(`document.documentElement.scrollWidth - innerWidth`);
        assert.ok(over <= 0, `${name} is ${over}px too wide`);
        await shot(p, name);
      }
    }
    noErrors(p);
  },

  async 'Operator: receipt and batch, saved once even on a double-click, no costs on the overview'() {
    const p = await b.login('Operator');
    assert.deepEqual(await menu(p), ['dashboard', 'production-batch', 'purchases']);
    assert.ok(!/₹|cost|invoice|overdue/i.test(await p.ev(`${MAIN}.innerText`)), 'no prices or sales');
    const count = (kind) => p.ev(`DB.qcPendingCounts().${kind}`);

    await go(p, 'purchases', { tab: 'grn' });
    await p.fill('#g-mat', 'Latex');
    await p.ev(`{ const s = document.querySelector('#g-sup'); if (!s.value) s.selectedIndex = 1; }`);
    for (const [sel, v] of [['#g-challan', 'CH-77'], ['#g-vehicle', 'MH-12-1'], ['#g-challan-qty', '0.125'], ['#g-gross', 12525], ['#g-tare', 12400]]) await p.fill(sel, v);
    assert.equal(await p.ev(`document.querySelector('#g-net-mt').value`), '0.125');
    await shot(p, 'receipt-filled');
    await p.mouse('#g-draft-btn', 2);
    await p.until(`document.querySelector('[data-open-draft]')`);
    assert.equal(await p.ev(`document.querySelectorAll('[data-open-draft]').length`), 1, 'one draft');
    await p.mouse('[data-open-draft]');
    await p.until(`document.querySelector('#g-delete-btn')`);
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), 'CH-77');
    const receipts = await count('purchase');
    await p.mouse('#g-confirm-btn', 2);
    await p.until(`DB.qcPendingCounts().purchase > ${receipts}`);
    assert.equal(await count('purchase'), receipts + 1, 'one receipt');
    assert.equal(await p.ev(`DB.getGrnContext().drafts.length`), 0);

    await go(p, 'production-batch');
    await p.fill('#b-grade', 'RS');
    await p.fill('#b-bit-qty', 2);
    await p.fill('#b-fin-qty', 2.5);
    await p.ev(`{ const row = [...document.querySelectorAll('.inp-mat')].find((s) => s.value === 'Water').closest('tr'); const q = row.querySelector('input[type=number]'); q.value = 1500; q.dispatchEvent(new Event('input', { bubbles: true })); }`);
    await shot(p, 'batch-filled');
    const batches = await count('production');
    await p.mouse('#submit-batch-btn', 2);
    await p.until(`DB.qcPendingCounts().production > ${batches}`);
    assert.equal(await count('production'), batches + 1, 'one batch');
    noErrors(p);
  },

  async 'QC: quantities without prices; approve adds stock, reject does not'() {
    const p = await b.login('QC');
    assert.deepEqual(await menu(p), ['qc']);
    await p.ev(`['a', 'b'].forEach((n) => DB.saveReceipt({ isConfirm: true, material: 'Latex', supplierId: 5, challanNo: n, vehicleNo: 'V', challanQty: 0.1,
      grossKg: 12500, tareKg: 12400, rate: 200, freight: 0, tax: 0, grade: 'Standard', tempC: null, certName: '', tankId: 3, remarks: '' }))`);
    await go(p, 'qc', { tab: 'purchase' });
    for (const decision of ['Approved', 'Rejected']) {
      await p.until(`document.querySelector('[data-qc-open]')`);
      const req = await p.ev(`DB.getQcRequests().purchase.find((r) => r.id == document.querySelector('[data-qc-open]').dataset.qcOpen)`);
      await p.mouse('[data-qc-open]');
      await p.until(`document.querySelector('#qc-form')`);
      const text = await p.ev(`${MODAL}.innerText`);
      assert.ok(/Net received/.test(text) && !/₹|cost/i.test(text), 'quantity without price');
      await shot(p, `qc-${decision}`);
      const tank = `DB.getInventory().tanks.find((t) => t.id === ${req.tank_id}).current_mt`;
      const before = await p.ev(tank);
      await p.upload('#qc-file', report);
      await p.fill('#qc-remarks', 'checked');
      await p.mouse(`[data-qc-decision=${decision}]`, 2);
      await p.until(`DB.getQcRequests().purchase.find((r) => r.id === ${req.id}).status === '${decision}' && ${modalClosed}`);
      assert.ok(Math.abs((await p.ev(tank)) - before - (decision === 'Approved' ? req.net_mt : 0)) < 1e-6, `stock after ${decision}`);
      await go(p, 'qc', { tab: 'purchase' });
    }
    noErrors(p);
  },

  async 'Sales: order to challan to invoice, each saved once'() {
    const p = await b.login('Manager');
    const ctx = (what) => p.ev(`DB.getSalesContext().${what}`);
    const counts = async () => [await ctx('orders.length'), await ctx('challans.length'), await ctx('invoices.length')];
    const [orders, challans, invoices] = await counts();
    await go(p, 'sales', { tab: 'orders', mode: 'new-order' });
    await p.ev(`{ const set = (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
      const n = document.querySelectorAll('#d-lines input[type=number]'); set(n[0], 1.125); }`);
    await p.mouse('#doc-form [type=submit]', 2);
    await p.until(`DB.getSalesContext().orders.length > ${orders}`);
    const so = await ctx('orders.reduce((a, o) => (o.id > a.id ? o : a))');
    assert.equal(so.items[0].qty, 1.125);

    await go(p, 'sales', { tab: 'challans', mode: 'new-challan', soId: so.id });
    await p.mouse('#d-draft', 2); // no vehicle yet
    await p.until(`DB.getSalesContext().challans.length > ${challans}`);
    const dc = await ctx('challans.reduce((a, d) => (d.id > a.id ? d : a))');
    await go(p, 'sales', { tab: 'challans' });
    await p.mouse(`[data-dc-status="Dispatched"][data-dc="${dc.id}"]`);
    await p.until(`document.querySelector('#veh-no')`);
    await shot(p, 'dispatch-vehicle');
    await p.fill('#veh-no', 'MH-12-TR-1');
    await p.mouse('#veh-form [type=submit]', 2);
    await p.until(`DB.getSalesContext().challans.find((d) => d.id === ${dc.id}).status === 'Dispatched'`);

    await go(p, 'sales', { tab: 'orders' });
    assert.equal(await p.ev(`document.querySelectorAll('[data-so-cancel="${so.id}"]').length`), 0, 'no Cancel once goods have left');
    await go(p, 'sales', { tab: 'invoices', mode: 'new-invoice', dcId: dc.id });
    await p.mouse('#doc-form [type=submit]', 2);
    await p.until(`DB.getSalesContext().invoices.length > ${invoices} && !${modalClosed}`);
    await shot(p, 'invoice');
    assert.deepEqual(await counts(), [orders + 1, challans + 1, invoices + 1], 'each saved once');
    assert.ok(/1\.125 MT/.test(await p.ev(`${MODAL}.innerText`)) && /\.\d\d\b/.test(await p.ev(`${MODAL}.innerText`)));
    await p.ev(`App.closeModal(); App.refreshCurrent()`);
    assert.ok(await p.ev(modalClosed), 'the invoice does not open again by itself');
    noErrors(p);
  },

  async 'Damaged saved data: the app explains it and can be reset'() {
    const p = await b.page('bm90IGEgZGF0YWJhc2U=');
    await p.until(`document.querySelector('#damaged-reset')`);
    await shot(p, 'damaged');
    await p.click('#damaged-reset');
    await p.until(`!document.querySelector('#damaged-reset') && window.DB && DB.savedData() && document.querySelector('#app-loading').classList.contains('hidden')`, 45000);
  }
};

let failed = 0;
try {
  await Promise.all(Object.entries(checks).map(async ([name, run]) => {
    try { await run(); console.log(`ok      ${name}`); }
    catch (err) { failed += 1; console.log(`FAILED  ${name}\n        ${String(err.stack || err).split('\n').slice(0, 6).join('\n        ')}`); }
  }));
} finally {
  await b.close();
}
process.exit(failed ? 1 : 0);
