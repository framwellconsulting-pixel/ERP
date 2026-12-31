// Checks the real app in Chrome: every page for every role, and a save through every form people use.
//   npm run test:web                          (builds the screens first)
//   node frontend/tests/check.mjs C:/shots         (also saves screenshots in that folder)
//   node frontend/tests/check.mjs "" Sales         (only the checks whose name contains "Sales")
// The checks run side by side on one server, so each looks for its own documents and never counts all of them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from './harness.mjs';

const [shots, only = ''] = process.argv.slice(2);
if (shots) fs.mkdirSync(shots, { recursive: true });
const report = path.join(os.tmpdir(), 'erp-qc-report.txt');
fs.writeFileSync(report, 'lab report');

const MAIN = '#main-content';
const MODAL = '#modal-body';
const NO_MODAL = `!document.querySelector('${MODAL}')`;
const shot = async (p, name) => { if (shots) await p.shot(path.join(shots, `${name.replace(/\W+/g, '-')}.png`)); };
const menu = (p) => p.ev(`[...document.querySelectorAll('.nav-item')].map((b) => b.dataset.page)`);
const at = (p) => p.ev(`location.pathname + location.search`);
const noErrors = (p) => assert.deepEqual(p.errors, [], 'console errors');
const has = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const saved = async (p, text) => { await p.until(has(text)); await p.settled(); }; // the message at the bottom
const joined = (text) => text.replace(/(\d) × ([\d,.]+) kg/g, '$1\u00a0×\u00a0$2\u00a0kg'); // "4 × 200 kg" never breaks across lines
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a}, expected ${b}`);

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const b = await launch();
const boss = await b.login('Manager'); // only asks the server, to see what was really saved
const receiptsOf = async (challanNo) => (await boss.api('/qc')).purchase.filter((r) => r.challan_no === challanNo);
const batchesOf = async (remarks) => (await boss.api('/qc')).production.filter((r) => r.source_remarks === remarks);
const tankMt = async (id) => (await boss.api('/inventory')).tanks.find((t) => t.id === id).current_mt;
const sales = async (list, test) => (await boss.api('/sales'))[list].filter(test);

const latex = (challanNo) => ({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo, vehicleNo: 'V', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, remarks: ''
});
async function pmbBatch(remarks) {
  const form = await boss.api('/batches/form?line=Line%202');
  const bitumen = form.tanks.filter((t) => t.category === 'bitumen').sort((x, y) => y.current_mt - x.current_mt)[0];
  return {
    isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: form.tanks.find((t) => t.category === 'finished_pmb').id, bitumenTankId: bitumen.id, bitumenQty: 1,
    bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90, containers: [{ capacityKg: 180, count: 5 }], startTime: '', endTime: '', remarks, items: []
  };
}

// The draft receipts are shared, so each check looks at the drafts of its own material.
const markDraft = (p, material) => p.ev(`(() => { const mine = [...document.querySelectorAll('[data-open-draft]')].filter((x) => x.parentElement.innerText.includes('${material}')); if (mine[0]) mine[0].id = 'mine'; return mine.length; })()`);
// "Quality & storage" was taken out of the goods receipt, for every role.
const noQualitySection = async (p, where) => assert.ok(!/quality|storage|grade|viscosity|temperature|certificate|unload/i.test(await p.text(where)), 'no quality and storage details');
const asked = (p) => p.ev(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/api/')).join(' ')`);

const checks = {
  async 'A new database without products or customers: the sales forms still open'() {
    const p = await b.login('Accountant');
    await p.ev(`{ const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (!String(a[0]).endsWith('/api/sales')) return r;
      const data = await r.json(); return Response.json({ ...data, customers: [], products: [], invoices: [], challans: [], finishedStock: {} }); }; }`);
    await p.go('/sales/invoices/new');
    assert.ok((await p.ev(`document.querySelector('.dl-prod').innerText`)).includes('HCl'), 'an invoice can still be for HCl');
    await p.go('/sales/challans/new');
    assert.match(await p.text(MAIN), /No products are set up yet/);
    noErrors(p);
  },

  async 'Plant setup: a tank and a product are added once, and the product is a new grade'() {
    const p = await b.login('Owner');
    await p.go('/setup');
    await p.click('#add-tank');
    for (const [sel, v] of [['#tank-name', 'Setup tank'], ['#tank-type', 'finished_polymer'], ['#tank-capacity', 40], ['#tank-low', 10]]) await p.fill(sel, v);
    await shot(p, 'setup tank');
    await p.mouse('#tank-form [type=submit]', 2);
    await saved(p, 'Setup tank saved.');
    await p.click('#add-product');
    for (const [sel, v] of [['#product-line', 'Line 3'], ['#product-name', 'Setup product'], ['#product-grade', 'Polymer Bitumen'], ['#product-rate', 60000]]) await p.fill(sel, v);
    await p.click('#product-form [type=submit]');
    await p.until(`document.querySelector('#product-form .form-error')?.innerText.includes('already a product')`);
    await p.fill('#product-grade', 'Setup grade');
    await p.mouse('#product-form [type=submit]', 2);
    await saved(p, 'Setup product saved.');
    await p.click('[aria-label="Edit Setup tank"]');
    await p.fill('#tank-capacity', 45);
    await p.click('#tank-form [type=submit]');
    await p.until(`document.querySelector('#setup-tanks').innerText.includes('45.0 MT')`);
    await p.click('#add-supplier');
    await p.fill('#supplier-name', 'Setup supplier');
    await p.mouse('#supplier-form [type=submit]', 2);
    await saved(p, 'Setup supplier saved.');
    await p.click('#add-material');
    await p.fill('#material-name', 'Setup material'); await p.fill('#material-tank', 'chemical');
    await p.mouse('#material-form [type=submit]', 2);
    await saved(p, 'Setup material saved.');
    const { tanks, products } = await boss.api('/plant-setup');
    assert.deepEqual([tanks.filter((t) => t.name === 'Setup tank').length, products.filter((x) => x.grade === 'Setup grade').length], [1, 1]);
    await p.go('/production?line=Line+3');
    assert.ok(await p.ev(`document.querySelector('#b-grade').innerText.includes('Setup grade')`));
    assert.ok(await p.ev(`document.querySelector('.inp-mat').innerText.includes('Setup material')`), 'offered without loading the page again');
    const operator = await b.login('Operator');
    await operator.go('/purchases/receipts');
    assert.ok(await operator.ev(`document.querySelector('#g-mat').innerText.includes('Setup material') && document.querySelector('#g-sup').innerText.includes('Setup supplier')`));
    noErrors(p);
  },

  async 'Plant setup: edit and delete in every list, and what an entry uses stays'() {
    const p = await b.login('Manager');
    await p.go('/setup');
    for (const [kind, fields] of Object.entries({
      tank: [['#tank-type', 'polymer'], ['#tank-capacity', 5], ['#tank-low', 0]], product: [['#product-line', 'Line 2'], ['#product-grade', 'Gone grade']], material: [['#material-tank', 'polymer']], supplier: []
    })) {
      await p.click(`#add-${kind}`);
      for (const [sel, v] of [[`#${kind}-name`, `Gone ${kind}`], ...fields]) await p.fill(sel, v);
      await p.click(`#${kind}-form [type=submit]`);
      await p.until(`document.querySelector('[aria-label="Edit Gone ${kind}"]')`);
      await p.click(`[aria-label="Edit Gone ${kind}"]`);
      await p.fill(`#${kind}-name`, `Renamed ${kind}`);
      await p.click(`#${kind}-form [type=submit]`);
      await p.until(`document.querySelector('[aria-label="Delete Renamed ${kind}"]')`);
      await p.click(`[aria-label="Delete Renamed ${kind}"]`);
      if (kind === 'tank') await shot(p, 'setup delete');
      await p.mouse(`${MODAL} .btn-danger`, 2);
      await saved(p, `Renamed ${kind} deleted.`);
      await p.until(`!document.querySelector('[aria-label="Delete Renamed ${kind}"]')`);
    }
    await p.click('#setup-suppliers [aria-label^="Delete"]');
    await p.click(`${MODAL} .btn-danger`);
    await p.until(has('used in entries already saved'));
    noErrors(p);
  },

  async 'A name missing from a dropdown is added there, and what was typed stays'() {
    const p = await b.login('Manager');
    const pick = async (sel, ready) => { await p.fill(sel, '+new'); await p.until(`document.querySelector('${ready}')`); };
    const chosen = (sel) => p.ev(`{ const s = document.querySelector('${sel}'); s.options[s.selectedIndex].text; }`);
    await p.go('/production?line=Line+2');
    await p.fill('#b-bit-qty', 3.21);
    await p.fill('#b-remarks', 'typed first');
    await pick('#b-grade', '#product-form');
    await p.fill('#product-name', 'Dropdown product');
    await p.fill('#product-grade', 'Dropdown  grade');
    await p.click('#product-form [type=submit]');
    await p.until(NO_MODAL);
    await pick('#b-out-tank', '#tank-form');
    for (const [sel, v] of [['#tank-name', 'Dropdown tank'], ['#tank-capacity', 30], ['#tank-low', 0]]) await p.fill(sel, v);
    await p.click('#tank-form [type=submit]');
    await p.until(NO_MODAL);
    await pick('.inp-mat', '#material-form');
    await p.fill('#material-name', 'Dropdown material'); await p.fill('#material-tank', 'chemical');
    await shot(p, 'dropdown add');
    await p.click('#material-form [type=submit]');
    await p.until(NO_MODAL);
    assert.deepEqual([await chosen('#b-grade'), await chosen('#b-out-tank'), await chosen('.inp-mat')], ['Dropdown grade', 'Dropdown tank (0%)', 'Dropdown material']);
    assert.deepEqual([await p.ev(`document.querySelector('#b-bit-qty').value`), await p.ev(`document.querySelector('#b-remarks').value`)], ['3.21', 'typed first']);
    assert.equal((await batchesOf('typed first')).length, 0, 'the batch itself was not sent');
    await p.go('/purchases/receipts');
    await p.fill('#g-challan', 'KEEP');
    await pick('#g-sup', '#supplier-form');
    await p.fill('#supplier-name', 'Dropdown supplier');
    await p.click('#supplier-form [type=submit]');
    await p.until(NO_MODAL);
    assert.deepEqual([await chosen('#g-sup'), await p.ev(`document.querySelector('#g-challan').value`)], ['Dropdown supplier', 'KEEP']);
    await p.go('/purchases/bom/new');
    await pick('.bc-mat', '#material-form');
    await p.fill('#material-name', 'Dropdown part'); await p.fill('#material-tank', 'chemical');
    await p.click('#material-form [type=submit]');
    await p.until(NO_MODAL);
    assert.equal(await chosen('.bc-mat'), 'Dropdown part');
    await p.go('/sales/challans/new');
    await pick('.dl-prod', '#product-form');
    for (const [sel, v] of [['#product-line', 'Line 1'], ['#product-name', 'Dropdown sale'], ['#product-grade', 'Sale grade'], ['#product-rate', 4321]]) await p.fill(sel, v);
    await p.click('#product-form [type=submit]');
    await p.until(NO_MODAL);
    assert.deepEqual([await chosen('.dl-prod'), await p.ev(`document.querySelector('.dl-rate').value`)], ['Dropdown sale', '4321']);
    // On top of another window, which stays open.
    await p.go('/purchases/orders');
    await p.click('#po-new-btn');
    await p.fill('.po-qty', 7);
    await pick('.po-mat', '#material-form');
    await p.fill('#material-name', 'Dropdown order'); await p.fill('#material-tank', 'chemical');
    await p.click('#material-form [type=submit]');
    await p.until(`!document.querySelector('#material-form')`);
    assert.deepEqual([await chosen('.po-mat'), await p.ev(`document.querySelector('.po-qty').value`), await p.ev(`document.querySelector('.po-rate').value`)], ['Dropdown order', '7', '0']);
    const operator = await b.login('Operator');
    await operator.go('/purchases/receipts');
    assert.ok(await operator.ev(`{ const o = [...document.querySelector('#g-mat').options].at(-1); o.disabled && /Ask the Manager/.test(o.text); }`));
    noErrors(p);
    noErrors(operator);
  },

  async 'A line that is not set up: the manager is led to Plant Setup, the operator to the manager'() {
    for (const role of ['Manager', 'Operator']) {
      const p = await b.login(role);
      await p.ev(`{ const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (!String(a[0]).includes('/api/batches/form')) return r;
        return Response.json({ ...(await r.json()), grades: [], tanks: [] }); }; }`);
      await p.go('/production?line=Line+1');
      await p.until(`document.querySelector('#line-not-set-up')`);
      if (role === 'Operator') assert.match(await p.text(MAIN), /Ask the Manager or the Owner/);
      else {
        await p.click('#open-setup');
        await p.until(`document.querySelector('#setup-tanks')`);
      }
      noErrors(p);
    }
  },

  async 'Every page opens, on a computer and on a phone'() {
    const p = await b.login('Manager');
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases', 'qc', 'sales', 'report', 'setup']);
    const pages = [
      '/overview', '/production?line=Line+1', '/production?line=Line+2', '/production?line=Line+3', '/purchases/receipts', '/purchases/bom', '/purchases/bom/new', '/purchases/orders', '/qc/purchase', '/qc/production?filter=all', '/inventory', '/report', '/setup',
      ...['customers', 'challans', 'trucks', 'invoices', 'returns', 'payments', 'credits', 'challans/new', 'invoices/new'].map((x) => `/sales/${x}`)
    ];
    for (const [width, height] of [[1360, 900], [390, 844]]) {
      await p.size(width, height);
      for (const address of pages) {
        await p.go(address);
        const name = `${address.slice(1)} ${width}`;
        const text = await p.text(MAIN);
        assert.ok(text.length > 100, `${name} is empty`);
        assert.ok(!/undefined|NaN|\[object|has a fault|could not be loaded/.test(text), `${name} shows a broken value`);
        const over = await p.ev(`document.documentElement.scrollWidth - innerWidth`);
        assert.ok(over <= 0, `${name} is ${over}px too wide`);
        await shot(p, name);
      }
    }
    noErrors(p);
  },

  async 'Signing in: wrong password, another user in the same tab, and an ended session'() {
    const p = await b.page();
    await p.until(`document.querySelector('[data-demo-role]')`);
    await p.fill('#login-email', 'manager@petrochem.in');
    await p.fill('#login-password', 'wrong');
    const shown = () => p.ev(`[document.querySelector('#login-password').type, document.querySelector('#login-password').value, document.querySelector('#show-password').ariaLabel].join()`);
    await p.click('#show-password');
    assert.equal(await shown(), 'text,wrong,Hide password');
    await shot(p, 'password shown');
    await p.click('#show-password');
    assert.equal(await shown(), 'password,wrong,Show password');
    await p.click('#login-form [type=submit]');
    await p.until(`document.querySelector('.login-form .form-error')`);
    await p.click('[data-demo-role="Manager"]');
    await p.click('#login-form [type=submit]');
    await p.until(`document.querySelector('#reset-db-btn')`);
    await p.click('#logout-btn');
    await p.until(`document.querySelector('[data-demo-role]')`);
    await p.click('[data-demo-role="Operator"]');
    await p.click('#login-form [type=submit]');
    await p.until(`document.querySelector('#quick-receive')`);
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases']);
    assert.ok(!/₹/.test(await p.text(MAIN)), 'nothing left over from the manager');
    await p.ev(`fetch('/api/logout', { method: 'POST' })`); // the session ends while the page is open
    await p.click('[data-page="purchases"]');
    await p.until(`document.querySelector('#login-form')`);
  },

  async 'Operator: page access, overview without costs, receipt and batch saved once on a double-click'() {
    const p = await b.login('Operator');
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases']);
    assert.equal(await p.ev(`document.querySelectorAll('#reset-db-btn, .dash-switcher').length`), 0, 'no reset button and no custom dashboards');
    assert.ok(!/₹|cost|invoice|overdue/i.test(await p.text(MAIN)), 'no prices or sales');
    for (const address of ['/sales/challans', '/qc/purchase', '/inventory', '/report', '/nothing']) {
      await p.go(address);
      assert.equal(await at(p), '/overview', `${address} is closed to operators`);
    }

    for (const tab of ['bom', 'orders', 'receipts']) {
      await p.go(`/purchases/${tab}`);
      assert.equal(await at(p), `/purchases/${tab}`);
      assert.ok(/₹/.test(await p.text(MAIN)), `prices on ${tab}`);
    }
    assert.equal(await p.ev(`document.querySelectorAll('#g-rate, #receipt-costs').length`), 1, 'enters the cost, but does not correct a confirmed one');
    await p.fill('#g-mat', 'Latex');
    for (const [sel, v] of [['#g-sup', 5], ['#g-challan', 'OP-77'], ['#g-vehicle', 'MH-12-1'], ['#g-challan-qty', '0.125'], ['#g-gross', 12525], ['#g-tare', 12400]]) await p.fill(sel, v);
    assert.equal(await p.ev(`document.querySelector('#g-net-mt').value`), '0.125');
    await p.mouse('#g-draft-btn', 2);
    await saved(p, 'saved as draft');
    assert.equal(await markDraft(p, 'Latex'), 1, 'one draft');
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), '', 'the form starts again');
    await p.mouse('#mine');
    await p.until(`document.querySelector('#g-delete-btn')`);
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), 'OP-77');
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    assert.equal((await receiptsOf('OP-77')).length, 1, 'one receipt');
    assert.equal((await p.api('/receipts/form')).drafts.filter((d) => d.challan_no === 'OP-77').length, 0);

    await p.go('/production?line=Line+1');
    await p.mouse('#submit-batch-btn');
    assert.equal((await batchesOf('op batch')).length, 0);
    for (const [sel, v] of [['#b-grade', 'RS'], ['#b-bit-temp', 142], ['#b-soap-ph', 2.4], ['#b-bit-qty', 2]]) await p.fill(sel, v);
    await p.fill('.ct-capacity', 500);
    await p.fill('.ct-count', 5);
    await p.fill('#b-remarks', 'op batch');
    await p.fill('#inputs-tbody tr:first-child .inp-qty', 1500); // water
    const drafts = () => p.ev(`[...document.querySelectorAll('[data-status="Draft"]')].map((row) => row.dataset.draftId)`);
    const old = await drafts(); // the sample data has one
    await p.mouse('#save-draft-btn', 2);
    await saved(p, 'saved as draft');
    const added = (await drafts()).filter((id) => !old.includes(id));
    assert.equal(added.length, 1, 'one draft batch');
    await p.mouse(`[data-draft-id="${added[0]}"]`);
    await p.until(`document.querySelector('#cancel-draft-btn')`);
    assert.deepEqual(await p.ev(`['#b-grade', '#b-bit-qty', '#b-fin-qty', '#b-remarks', '.inp-qty'].map((s) => document.querySelector(s).value)`), ['RS', '2', '2.50', 'op batch', '1500']);
    await p.go('/overview');
    assert.ok(/Running/.test(await p.text(MAIN)), 'the line runs while its draft is open');
    await p.go('/production');
    assert.ok(await p.ev(`Boolean(document.querySelector('#cancel-draft-btn'))`), 'the draft is still open after looking at another page');
    await p.fill('.ct-count', 40);
    await p.mouse('#submit-batch-btn');
    await p.until(has('is more than the raw material used'));
    assert.equal(await p.ev(`document.querySelector('#b-bit-qty').value`), '2', 'a refused save keeps what was typed');
    await p.fill('.ct-count', 5);
    await p.mouse('#submit-batch-btn', 2);
    await saved(p, 'sent to QC');
    assert.equal((await batchesOf('op batch')).length, 1, 'one batch');
    noErrors(p);
  },

  async 'Gatekeeper: only the goods receipt, with its cost, one receipt on a double-click; the Accountant corrects its cost'() {
    const [{ poId }] = await boss.api('/purchase-orders', { lines: [{ supplierId: 5, material: 'Latex', qty: 125, rate: 187.5 }] });
    const poItem = (await boss.api('/purchase-orders')).orders.find((o) => o.id === poId).items[0];
    const p = await b.login('Gatekeeper');
    assert.deepEqual(await menu(p), ['purchases']);
    assert.equal(await at(p), '/purchases/receipts');
    for (const address of ['/overview', '/production', '/purchases/orders', '/purchases/bom', '/sales', '/qc/purchase', '/diesel', '/report']) {
      await p.go(address);
      assert.equal(await at(p), '/purchases/receipts', `${address} is closed to the gate`);
    }
    assert.ok(!/purchase-orders|boms|dashboards|overview/.test(await asked(p)), 'asks for nothing it may not have');
    const ownForm = async () => {
      assert.equal(await p.ev(`document.querySelectorAll('.subtabs, #receipt-costs, #reset-db-btn').length`), 0, 'no other tabs, and no correcting of costs');
      assert.ok(await p.ev(`Boolean(document.querySelector('#g-rate') && document.querySelector('#g-freight') && document.querySelector('#g-tax'))`), 'the cost');
      assert.ok(!/undefined|NaN/.test(await p.text(MAIN)));
      await noQualitySection(p, MAIN);
    };
    await ownForm();
    await shot(p, 'gate receipt');
    await p.size(390, 844);
    await p.go('/purchases/receipts');
    assert.ok(await p.ev(`document.documentElement.scrollWidth - innerWidth`) <= 0, 'fits a phone');
    await shot(p, 'gate receipt phone');
    await p.size(1360, 900);

    await p.fill('#g-mat', 'Acid');
    for (const [sel, v] of [['#g-sup', 5], ['#g-challan', 'GATE-77'], ['#g-vehicle', 'MH-12-1'], ['#g-challan-qty', '0.125'], ['#g-gross', 12525], ['#g-tare', 12400]]) await p.fill(sel, v);
    await p.mouse('#g-draft-btn', 2);
    await saved(p, 'saved as draft');
    assert.equal(await markDraft(p, 'Acid'), 1, 'one draft');
    await p.mouse('#mine');
    await p.until(`document.querySelector('#g-delete-btn')`);
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), 'GATE-77');
    await ownForm();
    await p.fill('#g-rate', 63.5);
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    const [own, ...more] = await receiptsOf('GATE-77');
    assert.equal(more.length, 0, 'one receipt');
    near(own.landed_cost_per_unit, 63.5, 'the rate the gate entered');

    await p.fill('#g-po', poItem.id);
    assert.equal(await p.ev(`document.querySelector('#g-rate').value`), '187.5', 'filled in from the order');
    assert.deepEqual(await p.ev(`['#g-challan-qty', '#g-gross', '#g-tare'].map((s) => document.querySelector(s).value)`), ['', '', ''], 'nobody weighed yet');
    for (const [sel, v] of [['#g-challan-qty', '0.125'], ['#g-gross', 12525], ['#g-tare', 12400]]) await p.fill(sel, v);
    await p.fill('#g-po', '');
    await p.fill('#g-po', poItem.id);
    assert.deepEqual(await p.ev(`['#g-challan-qty', '#g-gross', '#g-tare'].map((s) => document.querySelector(s).value)`), ['0.125', '12525', '12400'], 'choosing the order keeps the weights');
    await p.fill('#g-challan', 'GATE-PO');
    await p.fill('#g-vehicle', 'MH-12-2');
    await p.mouse('#g-confirm-btn');
    await saved(p, 'sent to QC');
    const landed = async () => (await receiptsOf('GATE-PO'))[0].landed_cost_per_unit;
    near(await landed(), 187.5, 'the rate of the PO line');
    noErrors(p);

    const a = await b.login('Accountant');
    await a.go('/purchases/receipts');
    await a.fill('#g-challan', 'half typed');
    await a.mouse(`[data-edit-cost="${(await receiptsOf('GATE-PO'))[0].ref_id}"]`);
    await a.until(`document.querySelector('#cost-form')`);
    await a.fill('#c-rate', 0);
    await a.press('Save cost', '#cost-form');
    await a.until(`document.querySelector('#cost-form .form-error')`);
    await a.fill('#c-rate', 190);
    await a.fill('#c-freight', 250);
    await shot(a, 'correct a cost');
    await a.press('Save cost', '#cost-form', 2);
    await a.until(NO_MODAL);
    near(await landed(), 192, 'landed rate');
    assert.ok(/190\.00/.test(await a.text('#receipt-costs')));
    assert.equal(await a.ev(`document.querySelector('#g-challan').value`), 'half typed', 'the receipt being typed stays');
    await shot(a, 'receipts accountant');
    noErrors(a);
  },

  async 'Accountant: overview with money, purchases and sales, nothing else'() {
    const p = await b.login('Accountant');
    assert.deepEqual(await menu(p), ['overview', 'purchases', 'sales']);
    const text = await p.text(MAIN);
    assert.ok(/Unpaid invoices/i.test(text) && /₹/.test(text) && !/undefined|NaN/.test(text));
    assert.ok(!/dashboards/.test(await asked(p)), 'does not ask for the custom dashboards');
    assert.equal(await p.ev(`document.querySelectorAll('#reset-db-btn, .dash-switcher, #quick-new-batch').length`), 0, 'no reset, custom dashboards or new batch');
    assert.equal(await p.ev(`document.querySelectorAll('#quick-receive').length`), 1);
    await shot(p, 'overview accountant');
    for (const [address, lands] of [['/purchases/orders'], ['/purchases/bom'], ['/sales/invoices'], ['/sales/invoices/new'], ['/sales/payments'], ['/production', '/overview'], ['/qc/purchase', '/overview'], ['/diesel', '/overview'], ['/report', '/overview'], ['/inventory', '/overview']]) {
      await p.go(address);
      assert.equal(await at(p), lands || address);
      assert.ok(!/undefined|NaN|has a fault|could not be loaded/.test(await p.text(MAIN)), address);
    }
    await p.go('/overview');
    await p.fill('#dash-range-select', '30days');
    await p.until(`document.querySelector('[data-batch-id]')`);
    await p.click('[data-batch-id]');
    await p.until(`document.querySelector('${MODAL}')`);
    assert.ok(/Cost per MT/i.test(await p.text(MODAL)), 'batch details with costs');
    noErrors(p);
  },

  async 'Owner: everything the manager has'() {
    const p = await b.login('Owner');
    assert.deepEqual(await menu(p), await menu(boss));
    assert.equal(await p.ev(`document.querySelectorAll('#reset-db-btn, #dash-new').length`), 2);
    for (const address of ['/production', '/purchases/bom', '/qc/purchase', '/sales/invoices', '/report', '/inventory']) {
      await p.go(address);
      assert.equal(await at(p), address);
      assert.ok(!/undefined|NaN|has a fault|could not be loaded/.test(await p.text(MAIN)), address);
    }
    await p.go('/diesel');
    assert.equal(await at(p), '/overview', 'the diesel page is gone');
    noErrors(p);
  },

  async 'QC: quantities without prices; approve adds stock, reject does not'() {
    await boss.api('/receipts', latex('QC-1'));
    await boss.api('/receipts', latex('QC-2'));
    await boss.api('/batches', await pmbBatch('qc 1'));
    await boss.api('/batches', await pmbBatch('qc 2'));
    const p = await b.login('QC');
    assert.deepEqual(await menu(p), ['qc']);
    await p.go('/overview');
    assert.equal(await at(p), '/qc/purchase', 'the overview is closed to QC');

    for (const [tab, find, keys, amount] of [['purchase', receiptsOf, ['QC-1', 'QC-2'], 'net_mt'], ['production', batchesOf, ['qc 1', 'qc 2'], 'finished_qty_mt']]) {
      for (const [i, decision] of ['Approved', 'Rejected'].entries()) {
        const [r] = await find(keys[i]);
        const tankId = tab === 'purchase' ? 3 : (await boss.api('/inventory')).tanks.find((t) => t.name === r.tank_name).id;
        await p.go(`/qc/${tab}`);
        await p.mouse(`[data-qc-open="${r.id}"]`);
        await p.until(`document.querySelector('#qc-form')`);
        await p.settled();
        const text = await p.text(MODAL);
        assert.ok(/Net received|Finished qty/i.test(text) && !/₹|cost/i.test(text), 'quantity without price');
        if (tab === 'purchase') {
          await noQualitySection(p, MODAL);
          assert.ok(!/tank/i.test(text), 'no tank');
        }
        await shot(p, `qc ${tab} ${decision}`);
        await p.click(`[data-qc-decision=${decision}]`);
        await p.until(has('Add QC remarks and a QC report file first'));
        const before = await tankMt(tankId);
        await p.upload('#qc-file', report);
        await p.fill('#qc-remarks', 'checked');
        await p.mouse(`[data-qc-decision=${decision}]`, 2);
        await p.until(NO_MODAL);
        await p.settled();
        const [after] = await find(keys[i]);
        assert.equal(after.status, decision);
        near(await tankMt(tankId), before + (decision === 'Approved' ? r[amount] : 0), `stock after ${decision} ${tab}`);
        assert.equal(await p.ev(`fetch('/api/qc/${r.id}/file').then((x) => x.text())`), 'lab report');
      }
    }

    // The browser's Back button closes an open window instead of leaving it over another page.
    await p.go('/qc/purchase?filter=all');
    await p.go('/qc/production?filter=all');
    await p.click('[data-qc-open]');
    await p.until(`document.querySelector('${MODAL}')`);
    await p.ev(`history.back()`);
    await p.until(`location.pathname === '/qc/purchase' && ${NO_MODAL}`);
    noErrors(p);
  },

  async 'Output in containers: rows on a computer and a phone, a draft, a bad row, and where the containers are shown'() {
    const p = await b.login('Operator');
    await p.go('/production?line=Line+2');
    const value = () => p.ev(`document.querySelector('#b-fin-qty').value`);
    const typed = () => p.ev(`[...document.querySelectorAll('.container-row input')].map((x) => x.value).join('|')`);
    const row = (n, part) => `.container-row:nth-child(${n}) ${part}`;
    assert.deepEqual([await value(), await typed()], ['0.00', '|']);
    assert.ok(await p.ev(`document.querySelector('#b-fin-qty').readOnly`));
    for (const [sel, v] of [['#b-grade', 'PMB 40'], ['#b-bit-temp', 170], ['#b-blend-temp', 180], ['#b-mix-time', 90], ['#b-bit-qty', 3], ['#b-remarks', 'web containers']]) await p.fill(sel, v);

    await p.size(390, 844);
    await p.mouse('[data-size="200"]'); // fills the blank row
    await p.fill(row(1, '.ct-count'), 4);
    await p.mouse('[data-size="1000"]'); // adds a row
    await p.mouse('[data-size="1000"]'); // it still waits for its count, so nothing to add
    assert.equal(await typed(), '200|4|1000|');
    await p.mouse('#add-container-btn');
    await p.fill(row(3, '.ct-capacity'), 33.333);
    await p.fill(row(3, '.ct-count'), 3);
    assert.deepEqual([await typed(), await value()], ['200|4|1000||33.333|3', '0.90']);
    assert.ok(await p.ev(`document.documentElement.scrollWidth <= innerWidth`), 'fits the phone');
    const small = await p.ev(`[...document.querySelectorAll('.container-row input, .container-row button, .ct-sizes button')].filter((x) => x.getBoundingClientRect().height < 32).length`);
    assert.equal(small, 0, 'easy to tap');
    await p.ev(`document.querySelector('#containers').scrollIntoView({ block: 'center' })`);
    await shot(p, 'containers phone');
    await p.mouse('#submit-batch-btn');
    await p.until(has('Output row 2: enter the number of containers'));
    assert.equal((await batchesOf('web containers')).length, 0);
    await p.size(1360, 900);

    // A draft keeps the half-filled row.
    await p.mouse('#save-draft-btn');
    await saved(p, 'saved as draft');
    const id = (await boss.api('/batches/form?line=Line%202')).recentEntries.filter((x) => x.status === 'Draft').map((x) => x.id).sort((x, y) => y - x)[0];
    await p.mouse(`[data-draft-id="${id}"]`);
    await p.until(`document.querySelector('#cancel-draft-btn')`);
    assert.equal(await typed(), '200|4|1000||33.333|3');
    await p.mouse(row(3, '.ct-remove'));
    await p.fill(row(2, '.ct-count'), 2);
    assert.deepEqual([await typed(), await value()], ['200|4|1000|2', '2.80']);
    assert.ok((await p.text('#batch-output')).includes(joined('4 × 200 kg + 2 × 1,000 kg')));
    await p.ev(`document.querySelector('#containers').scrollIntoView({ block: 'center' })`);
    await shot(p, 'containers');
    await p.mouse('#submit-batch-btn', 2);
    await saved(p, 'sent to QC');
    assert.equal(await typed(), '|', 'a fresh form');
    await p.mouse(row(1, '.ct-remove'));
    assert.equal(await typed(), '|', 'one row always stays');
    const [r, ...more] = await batchesOf('web containers');
    assert.deepEqual([r.finished_qty_mt, more.length], [2.8, 0]);

    const list = joined('4 × 200 kg + 2 × 1,000 kg');
    for (const role of ['QC', 'Operator', 'Accountant', 'Manager', 'Owner']) {
      const q = await b.login(role);
      if (role === 'QC') {
        await q.go('/qc/production');
        assert.ok((await q.text(MAIN)).includes(list), 'QC list');
        await shot(q, 'containers qc list');
        await q.click(`[data-qc-open="${r.id}"]`);
        await q.settled();
        assert.ok((await q.text(MODAL)).includes(list), 'QC window');
        await shot(q, 'containers qc window');
      } else {
        assert.deepEqual((await q.api(`/batches/${r.ref_id}`)).batch.containers, [{ capacityKg: 200, count: 4 }, { capacityKg: 1000, count: 2 }], role);
        await q.go('/overview');
        await q.until(`document.querySelector('[data-batch-id="${r.ref_id}"]')`);
        await q.click(`[data-batch-id="${r.ref_id}"]`);
        await q.until(`document.querySelector('#batch-containers')`);
        assert.ok((await q.text('#batch-containers')).includes(list), `${role} batch window`);
        if (role === 'Operator') await shot(q, 'containers batch window');
      }
      noErrors(q);
    }
    const m = await b.login('Manager');
    await m.go('/report');
    assert.ok((await m.text('.report-sheet')).includes(list), 'daily report');
    await shot(m, 'containers report');
    noErrors(m);

    // An older draft has a quantity and no containers.
    await p.ev(`{ const real = window.fetch; window.fetch = async (...a) => { const x = await real(...a); if (!String(a[0]).includes('/batches/form') || !String(a[0]).includes('draft')) return x;
      const data = await x.json(); return new Response(JSON.stringify({ ...data, draft: { ...data.draft, finished_qty_mt: 1.5 }, draftContainers: [] }), { status: 200 }); }; }`);
    await p.fill('#b-remarks', 'old draft web');
    await p.mouse('#save-draft-btn');
    await saved(p, 'saved as draft');
    const old = (await boss.api('/batches/form?line=Line%202')).recentEntries.filter((x) => x.status === 'Draft').map((x) => x.id).sort((x, y) => y - x)[0];
    await p.mouse(`[data-draft-id="${old}"]`);
    await p.until(`document.querySelector('#old-qty')`);
    assert.ok(/1\.50 MT and no containers/.test(await p.text('#old-qty')));
    await shot(p, 'containers old draft');
    await p.fill('.ct-capacity', 200);
    await p.fill('.ct-count', 2);
    assert.ok(!(await p.ev(`Boolean(document.querySelector('#old-qty'))`)));
    noErrors(p);
  },

  async 'Enter in a field never sends a batch or a receipt to QC; the button does, also from the keyboard'() {
    const p = await b.login('Operator');
    const drive = async (address, fields, form, submit, sent, more) => {
      await p.go(address);
      for (const [sel, v] of fields) await p.fill(sel, v);
      const inputs = await p.ev(`[...document.querySelectorAll('${form} input:not([readonly])')].map((x, i) => { x.dataset.n = i; return i; })`);
      assert.ok(inputs.length > 5);
      for (const n of inputs) await p.enter(`[data-n="${n}"]`);
      await p.settled();
      assert.equal((await sent()).length, 0, `${address}: nothing sent`);
      await more?.();
      await p.enter(submit);
      await saved(p, 'sent to QC');
      assert.equal((await sent()).length, 1, `${address}: the button sends it once`);
    };
    await drive('/production?line=Line+1', [['#b-grade', 'RS'], ['#b-bit-temp', 142], ['#b-soap-ph', 2.4], ['#b-bit-qty', 1], ['.ct-capacity', 200], ['.ct-count', 4], ['#b-remarks', 'enter batch']], '#batch-form', '#submit-batch-btn',
      async () => (await boss.api('/qc')).production.filter((r) => /^enter batch/.test(r.source_remarks)), async () => {
        await p.enter('#b-remarks');
        assert.ok((await p.ev(`document.querySelector('#b-remarks').value`)).includes('\n'), 'Enter in Remarks makes a new line');
      });
    await drive('/purchases/receipts', [['#g-mat', 'Latex'], ['#g-sup', 5], ['#g-challan', 'ENTER-1'], ['#g-vehicle', 'V'], ['#g-challan-qty', 0.01], ['#g-gross', 12410], ['#g-tare', 12400]], '#grn-form', '#g-confirm-btn', () => receiptsOf('ENTER-1'));
    // The fields that must be filled are still checked.
    await p.fill('#g-challan', '');
    await p.mouse('#g-confirm-btn');
    assert.ok(await p.ev(`document.activeElement.matches('#grn-form :invalid')`), 'the first missing field is shown');
    noErrors(p);
  },

  async 'Correcting: the Manager takes a batch and a receipt back from QC, others see it, and it is sent again'() {
    const o = await b.login('Operator');
    const body = { ...await pmbBatch('to correct') };
    const { batchId, batchNo } = await o.api('/batches', body);
    const { grnId, grnNo } = await o.api('/receipts', latex('FIX-1'));
    const m = await b.login('Manager');
    const [request] = await batchesOf('to correct');
    for (const role of ['QC', 'Operator']) {
      const q = role === 'QC' ? await b.login(role) : o;
      await q.go(role === 'QC' ? '/qc/production' : '/overview');
      await q.click(role === 'QC' ? `[data-qc-open="${request.id}"]` : `[data-batch-id="${batchId}"]`);
      await q.settled();
      assert.ok(!(await q.ev(`Boolean(document.querySelector('#edit-entry'))`)), `${role} has no Edit`);
      await q.click('[aria-label=Close]');
    }
    const oldPage = await b.login('QC');
    await oldPage.go('/qc/production');
    await oldPage.click(`[data-qc-open="${request.id}"]`);
    await oldPage.settled();

    await m.go('/qc/production');
    await m.click(`[data-qc-open="${request.id}"]`);
    await m.settled();
    await shot(m, 'correct edit button');
    await m.mouse('#edit-entry', 2);
    await m.until(`location.pathname === '/production' && document.querySelector('#correction-note')`);
    await m.settled();
    assert.ok(m.dialogs.some((d) => d.includes(`Edit ${batchNo}?`) && d.includes('raw material goes back to the tanks')), 'it says what will happen');
    assert.deepEqual(await m.ev(`['#b-no', '#b-grade', '#b-bit-qty', '#b-fin-qty', '.ct-capacity', '.ct-count'].map((s) => document.querySelector(s).value)`), [batchNo, 'PMB 40', '1', '0.90', '180', '5']);
    await shot(m, 'correct batch form');

    // QC still had the window open.
    await oldPage.fill('#qc-remarks', 'ok');
    await oldPage.upload('#qc-file', report);
    await oldPage.mouse('[data-qc-decision="Approved"]');
    await oldPage.until(has('taken back to correct it'));

    // Left as a draft, it stays easy to find, and the Operator cannot open it.
    await m.fill('.ct-count', 4);
    await m.mouse('#save-draft-btn');
    await saved(m, 'saved as draft');
    await m.go('/overview?d=overview');
    assert.ok((await m.text(MAIN)).includes('Being corrected') && (await m.text(MAIN)).includes(batchNo), 'an alert');
    await o.go('/production?line=Line+2');
    assert.ok((await o.text(`[data-draft-id="${batchId}"]`)).includes('Being corrected'));
    await o.mouse(`[data-draft-id="${batchId}"]`);
    await o.until(`document.querySelector('#locked-entry')`);
    assert.ok(!(await o.ev(`Boolean(document.querySelector('#batch-form'))`)));
    await shot(o, 'correct locked');
    await o.press('New batch', '#locked-entry');
    await o.until(`document.querySelector('#batch-form')`);
    await m.go('/report');
    assert.ok((await m.text('.report-sheet')).includes('because it is being corrected'));
    await m.size(390, 844);
    await m.go('/qc/production');
    assert.ok(await m.ev(`document.documentElement.scrollWidth <= innerWidth`), 'fits the phone');
    await shot(m, 'correct list phone');
    await m.mouse(`[data-correct="${batchId}"]`);
    await m.until(`document.querySelector('#correction-note')`);
    await m.settled();
    await m.size(1360, 900);
    await m.mouse('#submit-batch-btn', 2);
    await saved(m, 'sent to QC');
    const [r, ...more] = await batchesOf('to correct');
    assert.deepEqual([r.batch_no, r.finished_qty_mt, r.requested_by, r.reopened_by, more.length], [batchNo, 0.72, 'R. Sharma', 'V. Deshmukh', 0]);

    // The receipt, by the Owner: corrected, then another one deleted.
    const w = await b.login('Owner');
    const edit = async (challan) => {
      const [g] = await receiptsOf(challan);
      await w.go('/qc/purchase');
      await w.click(`[data-qc-open="${g.id}"]`);
      await w.settled();
      await w.mouse('#edit-entry');
      await w.until(`location.pathname === '/purchases/receipts' && document.querySelector('#correction-note')`);
      await w.settled();
    };
    const [{ lot_no: lotNo }] = await receiptsOf('FIX-1');
    await edit('FIX-1');
    assert.ok(await w.ev(`[...document.querySelectorAll('#grn-form input')].some((x) => x.value === '${lotNo}')`), 'the same lot number');
    assert.equal(await w.ev(`document.querySelector('#g-rate').value`), '200');
    await shot(w, 'correct receipt form');
    const gate = await b.login('Gatekeeper');
    await gate.go('/purchases/receipts');
    assert.ok(/being corrected by/.test(await gate.text(MAIN)) && !(await gate.ev(`Boolean(document.querySelector('[data-open-draft="${grnId}"]'))`)));
    await gate.go(`/purchases/receipts?draft=${grnId}`);
    await gate.until(`document.querySelector('#locked-entry')`);
    await w.fill('#g-gross', 12600);
    await w.mouse('#g-confirm-btn', 2);
    await saved(w, 'sent to QC');
    const [g, ...others] = await receiptsOf('FIX-1');
    assert.deepEqual([g.grn_no, g.lot_no, g.qty, others.length], [grnNo, lotNo, 200, 0]);
    await o.api('/receipts', latex('FIX-2'));
    await edit('FIX-2');
    await w.mouse('#g-delete-btn');
    await saved(w, 'deleted');
    assert.equal((await receiptsOf('FIX-2')).length, 0);
    [o, m, w, gate].forEach(noErrors);
  },

  async 'Line 3: a batch from the form to QC, on the overview, and a line that is not set up'() {
    const p = await b.login('Operator');
    await p.go('/overview');
    const cards = await p.ev(`[...document.querySelectorAll('.line-card-header')].map((x) => x.innerText)`);
    assert.ok(cards.length === 3 && /Line 3 · Polymer Bitumen/.test(cards[2]), String(cards));
    await p.go('/production');
    await p.click('[data-line="Line 3"]');
    await p.until(`document.querySelector('[data-line="Line 3"].active') && document.querySelector('#b-grade')`);
    await p.settled();
    assert.deepEqual(await p.ev(`[...document.querySelector('#b-grade').options].map((o) => o.text).filter((x) => x !== 'Setup grade')`), ['Select grade', 'Polymer Bitumen', 'Not here? Ask the Manager to add it']);
    assert.ok(/^Polymer Bitumen storage tank/.test(await p.ev(`document.querySelector('#b-out-tank').selectedOptions[0].text`)));
    for (const [sel, v] of [['#b-grade', 'Polymer Bitumen'], ['#b-bit-temp', 170], ['#b-blend-temp', 180], ['#b-mix-time', 90], ['#b-bit-qty', 1], ['.ct-capacity', 180], ['.ct-count', 5], ['#b-remarks', 'line 3 web']]) await p.fill(sel, v);
    await p.mouse('#submit-batch-btn', 2);
    await saved(p, 'sent to QC');
    const [r, ...more] = await batchesOf('line 3 web');
    assert.deepEqual([r.line, r.tank_name, more.length], ['Line 3', 'Polymer Bitumen storage tank', 0]);
    await boss.go('/qc/production');
    await boss.click(`[data-qc-open="${r.id}"]`);
    await boss.settled();
    assert.ok(/Polymer Bitumen · Polymer Bitumen/.test(await boss.text(MODAL)) && /Blending temp/i.test(await boss.text(MODAL)) && !/PMB|Soap/.test(await boss.text(MODAL)));
    await shot(boss, 'qc line 3');
    await boss.click('[aria-label=Close]');

    // A plant without a product for the line sees why it cannot enter a batch.
    await p.ev(`{ const real = window.fetch; window.fetch = async (...a) => { const r = await real(...a); if (!String(a[0]).includes('/batches/form')) return r;
      const data = await r.json(); return new Response(JSON.stringify({ ...data, grades: [] }), { status: 200 }); }; }`);
    await p.click('[data-line="Line 2"]');
    await p.until(`document.querySelector('#line-not-set-up')`);
    assert.ok(/Line 2 is not set up yet/.test(await p.text(MAIN)) && !(await p.ev(`Boolean(document.querySelector('#batch-form'))`)));
    await shot(p, 'line not set up');
    noErrors(p);
  },

  async 'Purchases: orders, planner, receiving against an order, bills of materials'() {
    const p = await b.login('Manager');
    const orders = async (notes) => (await boss.api('/purchase-orders')).orders.filter((o) => o.notes === notes);
    await p.go('/purchases/orders');
    await p.click('#po-new-btn');
    await p.fill('#po-supplier', 1);
    await p.fill('.po-qty', 3);
    await p.fill('#po-form input[type=text]', 'web check');
    await p.press('Create purchase order', '#po-form', 2);
    await saved(p, 'created.');
    const [po] = await orders('web check');
    assert.equal((await orders('web check')).length, 1, 'one order');
    assert.equal(po.items[0].qty, 3);

    await p.go(`/purchases/receipts?po=${po.items[0].id}`);
    assert.equal(await p.ev(`document.querySelector('#g-remarks').value`), `Against ${po.po_no}`);
    for (const [sel, v] of [['#g-challan-qty', 3], ['#g-gross', 15000], ['#g-tare', 12000]]) await p.fill(sel, v);
    await p.fill('#g-challan', 'PO-1');
    await p.fill('#g-vehicle', 'MH-1');
    const { receivingTanks } = await boss.api('/receipts/form');
    assert.ok((await p.text('#stock-preview-box')).includes(receivingTanks.Bitumen.name), 'the preview names the tank');
    await noQualitySection(p, MAIN);
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    const [receipt] = await receiptsOf('PO-1');
    assert.equal(receipt.po_no, po.po_no);
    near(receipt.net_mt, 3, 'the net weight');

    await p.go('/purchases/orders');
    await p.click('#po-new-btn');
    await p.fill('#po-supplier', 1);
    await p.fill('.po-qty', 1);
    await p.fill('#po-form input[type=text]', 'to cancel');
    await p.press('Create purchase order', '#po-form');
    await saved(p, 'created.');
    await p.press('Cancel', '.table-wrap tbody tr:first-child'); // the newest order is on top
    await p.press('Cancel purchase order', MODAL);
    await saved(p, 'cancelled.');
    assert.equal((await orders('to cancel'))[0].status, 'Cancelled');

    await p.go('/purchases/bom');
    await p.fill('.plan-qty', 900);
    await p.settled();
    await p.until(`!document.querySelector('#plan-create').disabled`); // off while it recalculates
    const planned = await p.ev(`document.querySelectorAll('#plan-req input:checked').length`);
    await p.mouse('#plan-create', 2);
    await saved(p, 'Created PO-');
    assert.equal(await at(p), '/purchases/orders');
    const fromPlan = (await boss.api('/purchase-orders')).orders.filter((o) => /900\.0 MT/.test(o.notes || ''));
    assert.equal(fromPlan.flatMap((o) => o.items).length, planned, 'one line for every material ticked');

    await p.go('/purchases/bom/new');
    await p.press('Save', '#bom-form');
    await p.until(`document.querySelector('#bom-form .form-error')`);
    await p.fill('#bom-name', 'Web check BOM');
    await p.ev(`document.querySelector('#bom-product').options[1].value`).then((v) => p.fill('#bom-product', v));
    await p.fill('.bc-mat', 'Bitumen');
    await p.fill('.bc-qty', 6);
    await p.press('Save', '#bom-form', 2);
    await saved(p, 'saved.');
    const bom = async () => (await boss.api('/boms')).boms.filter((x) => x.name.startsWith('Web check'));
    assert.equal((await bom()).length, 1);
    await p.go(`/purchases/bom/${(await bom())[0].id}`);
    await p.fill('#bom-name', 'Web check BOM 2');
    await p.press('Save', '#bom-form');
    await saved(p, 'updated.');
    assert.equal((await bom())[0].name, 'Web check BOM 2');
    await p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('Web check BOM 2')).id = 'mine'`);
    await p.press('Archive', '#mine');
    await p.press('Archive BOM', MODAL);
    await saved(p, 'archived.');
    assert.equal((await bom()).length, 0);
    noErrors(p);
  },

  async 'Sales: challan, invoice, payment, return and credit, each saved once'() {
    const p = await b.login('Manager');
    const NOTE = 'web check chain';
    const mine = async (list) => sales(list, (d) => d.notes === NOTE);

    for (const old of ['/sales', '/sales/orders', '/sales/quotes', '/sales/orders/5', '/sales/quotes/new']) {
      await p.go(old);
      assert.equal(await at(p), '/sales/challans', `${old} was removed`);
    }
    assert.ok(!/quote|sales order/i.test(await p.text(MAIN)), 'no quotes or sales orders');
    await p.go('/sales/challans/new?so=5'); // an old link: the order in it is ignored
    await p.press('Save & dispatch', '#doc-form');
    await p.until(`document.querySelector('#d-error')`); // no quantity yet
    await p.click('#d-new-cust');
    await p.fill('#cust-form #bill-name', 'Web Check Roads');
    await p.fill('#cust-form #bill-state', 'Gujarat');
    await p.press('Save customer', MODAL, 2);
    await saved(p, 'Customer saved.');
    assert.equal(await p.ev(`document.querySelector('#d-customer').selectedOptions[0].textContent`), 'Web Check Roads', 'the new customer is chosen');
    assert.ok(/IGST 18%/.test(await p.text('#d-totals')));
    await p.fill('.dl-qty', 1.125);
    await p.fill('#d-notes', NOTE);
    await p.fill('#d-vehicle', 'ENTER-1');
    const enterEverywhere = async () => {
      const inputs = await p.ev(`[...document.querySelectorAll('#doc-form input:not([readonly]):not([type=checkbox])')].map((x, i) => { x.dataset.n = i; return i; })`);
      assert.ok(inputs.length > 1);
      for (const n of inputs) await p.enter(`[data-n="${n}"]`);
      await p.settled();
    };
    await enterEverywhere();
    assert.equal((await mine('challans')).length, 0, 'Enter in a field does not dispatch');
    await p.fill('#d-vehicle', '');
    await p.mouse('#d-draft', 2); // no vehicle yet
    await saved(p, 'saved as draft.');
    const [dc, ...moreChallans] = await mine('challans');
    assert.equal(moreChallans.length, 0, 'one challan');
    assert.equal(dc.items[0].qty, 1.125);
    await p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('${dc.dc_no}')).id = 'mine'`);
    await p.press('Dispatch', '#mine');
    await p.until(`document.querySelector('#veh-no')`);
    await shot(p, 'dispatch vehicle');
    const emulsion = async () => (await boss.api('/sales')).finishedStock.finished_emulsion;
    const before = await emulsion();
    await p.fill('#veh-no', 'MH-12-TR-1');
    await p.press('Dispatch', MODAL, 2);
    await saved(p, 'dispatched (stock deducted)');
    near(await emulsion(), before - 1.125, 'stock after dispatch');

    await p.go(`/sales/invoices/new?dc=${dc.id}`);
    assert.ok(await p.ev(`document.querySelector('.dl-qty').readOnly && document.querySelector('#d-customer').disabled`), 'what was dispatched cannot be changed');
    await enterEverywhere();
    assert.equal((await mine('invoices')).length, 0, 'Enter in a field does not issue an invoice');
    await p.press('Save & issue invoice', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    await shot(p, 'invoice');
    assert.equal(await p.printedPages(), 1, 'printed on one sheet');
    const [inv, ...moreInvoices] = await mine('invoices');
    assert.equal(moreInvoices.length, 0, 'one invoice');
    near(await emulsion(), before - 1.125, 'the invoice does not take the stock again');
    assert.ok(/1\.125 MT/.test(await p.text(MODAL)) && /IGST 18%/.test(await p.text(MODAL)) && /Rupees .* Only/.test(await p.text(MODAL)));

    const invoice = () => boss.api(`/invoices/${inv.id}`);
    await p.click('#iv-pay');
    await p.fill('#pay-amt', 1000);
    await p.press('Save payment', MODAL, 2);
    await saved(p, 'Payment recorded');
    near((await invoice()).amount_paid, 1000, 'paid once');
    assert.equal(await p.ev(`document.querySelector('${MODAL}')?.innerText || ''`), '', 'the invoice does not open again by itself');
    await p.click(`[data-inv-view="${inv.id}"]`);
    await p.until(`document.querySelector('#iv-return')`);
    await p.click('#iv-return');
    await p.until(`document.querySelector('.sr-qty')`);
    await p.fill('.sr-qty', 0.5);
    await p.fill('#sr-reason', 'web check return');
    await p.click('#sr-restock');
    await p.press('Save return', MODAL, 2);
    await saved(p, 'issued for');
    assert.equal(await at(p), '/sales/returns');
    assert.equal((await sales('returns', (r) => r.reason === 'web check return')).length, 1);
    near(await emulsion(), before - 0.625, 'the return is back in stock');

    const note = async () => (await sales('creditNotes', (n) => n.customer_name === 'Web Check Roads'))[0];
    const row = async (address, text) => {
      await p.go(address);
      await p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(text)})).id = 'mine'`);
    };
    await row('/sales/credits', (await note()).cn_no);
    await p.press('Apply to invoice', '#mine');
    await p.fill('#ac-amt', 100);
    await p.press('Apply credit', MODAL, 2);
    await saved(p, 'applied.');
    near((await note()).applied_amount, 100, 'credit applied once');
    await row('/sales/credits', (await note()).cn_no);
    await p.press('Refund', '#mine');
    await p.press('Record refund', MODAL, 2);
    await saved(p, 'Refund recorded');
    near((await note()).balance, 0, 'all credit used');
    await p.go('/sales/payments');
    await p.click('#sales-new');
    await p.fill('#rp-inv', inv.id);
    const due = (await invoice()).balance;
    assert.equal(await p.ev(`document.querySelector('#pay-amt').value`), String(due), 'the amount follows the invoice');
    await p.press('Save payment', MODAL, 2);
    await saved(p, 'Payment recorded.');
    assert.equal((await invoice()).status, 'Paid');
    noErrors(p);
  },

  async 'Bill to and ship to: customer, challan, draft invoice and the printed page'() {
    const p = await b.login('Accountant');
    const NAME = 'Shree Siddhivinayak National Highway Infrastructure Construction and Toll Operations Private Limited';
    const LONG = `Gat No. 1184/2/B, Behind Laxminarayan Weighbridge, Pune-Bengaluru National Highway 48, Village Khed Shivapur, Taluka Haveli, District Pune ${'x'.repeat(70)} 412205`;
    const fits = async (what) => {
      const over = await p.ev(`(() => { const m = document.querySelector('${MODAL}') || document.querySelector('${MAIN}'); return [m, ...m.querySelectorAll('.address-blocks, .address-blocks *, .inv-parties, .inv-parties *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) && getComputedStyle(e).display !== 'inline').map((e) => e.className || e.tagName).join(); })()`);
      assert.equal(over, '', `${what} is too wide`);
    };
    const row = (find) => p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(find)})).id = 'mine'`);

    await p.go('/sales/customers');
    await p.click('#sales-new');
    await p.fill('#bill-name', 'Web Address Roads');
    await p.press('Save customer', MODAL, 2);
    await saved(p, 'Customer saved.');
    await row('Web Address Roads');
    await p.press('Edit', '#mine');
    await p.fill('#bill-name', NAME);
    await p.fill('#bill-address', LONG);
    await p.click('#ship-same');
    assert.equal(await p.ev(`document.querySelector('#ship-name').value`), NAME, 'ship to starts as a copy');
    await p.fill('#ship-name', 'Site store');
    await p.fill('#ship-state', 'Gujarat');
    await fits('the customer window');
    await shot(p, 'customer addresses');
    await p.press('Save customer', MODAL, 2);
    await saved(p, 'Customer saved.');
    const [customer] = await sales('customers', (c) => c.name === NAME);
    assert.deepEqual([customer.ship_to.name, customer.ship_to.state], ['Site store', 'Gujarat']);

    // The form: filled from the customer, and the GST follows bill to only.
    const tax = () => p.text('#d-totals');
    await p.go('/sales/challans/new');
    await p.fill('#d-customer', customer.id);
    assert.equal(await p.ev(`document.querySelector('#ship-name').value`), 'Site store');
    assert.ok(/CGST 9%/.test(await tax()), 'shipping to Gujarat does not change the GST');
    await p.click('#ship-same');
    await p.fill('#bill-city', 'Khed');
    await p.fill('#bill-state', 'Gujarat');
    assert.ok(/IGST 18%/.test(await tax()));
    await p.fill('#bill-gstin', '09AABCD1234E1Z9');
    await p.fill('.dl-qty', 0.25);
    await p.press('Save as draft', '#doc-form');
    await p.until(`/does not belong to Gujarat/.test(document.querySelector('#d-error')?.innerText)`);
    await p.fill('#bill-state', 'Uttar Pradesh');
    await shot(p, 'challan form addresses');
    await p.size(390, 844);
    await fits('the form on a phone');
    await shot(p, 'challan form addresses phone');
    await p.size(1360, 900);
    await p.press('Save as draft', '#doc-form', 2);
    await saved(p, 'saved as draft.');
    const mine = async () => (await sales('challans', (d) => d.customer_id === customer.id))[0];
    assert.deepEqual((await mine()).ship_to, (await mine()).bill_to, 'ship to followed bill to');
    assert.equal((await mine()).bill_to.city, 'Khed');
    await row((await mine()).dc_no);
    await p.press('Edit addresses', '#mine');
    assert.ok(await p.ev(`document.querySelector('#ship-same').checked`));
    await p.click('#ship-same');
    await p.fill('#ship-name', NAME);
    await p.fill('#ship-address', LONG);
    await p.fill('#ship-city', 'Surat');
    await p.press('Save addresses', MODAL, 2);
    await saved(p, 'saved.');
    assert.deepEqual([(await mine()).ship_to.city, (await mine()).bill_to.city], ['Surat', 'Khed']);

    // A draft invoice: its own addresses, then locked.
    const { dc_date: date, id: dcId } = await mine();
    await boss.api(`/challans/${dcId}/status`, { status: 'Cancelled' });
    const { invoiceId } = await boss.api('/invoices', { customerId: customer.id, invoiceDate: date, dueDate: date, items: [{ productId: (await boss.api('/sales')).charges[0].id, qty: 10, rate: 100 }] });
    const inv = () => boss.api(`/invoices/${invoiceId}`);
    await p.go(`/sales/invoices?open=${invoiceId}`);
    await p.until(`document.querySelector('#iv-address')`);
    await p.click('#iv-address');
    await p.fill('#bill-gstin', '');
    await p.fill('#bill-state', 'Gujarat');
    await p.fill('#ship-name', NAME);
    await p.fill('#ship-address', LONG);
    await p.press('Save addresses', MODAL, 2);
    await saved(p, 'saved.');
    assert.deepEqual([(await inv()).igst, (await inv()).cgst, (await inv()).customer_id], [180, 0, customer.id]);
    await p.click(`[data-inv-view="${invoiceId}"]`);
    await p.until(`document.querySelector('#iv-issue')`);
    await p.press('Issue invoice', MODAL, 2);
    await saved(p, 'Invoice issued');
    await p.click(`[data-inv-view="${invoiceId}"]`);
    await p.until(`document.querySelector('.invoice-sheet')`);
    assert.equal(await p.ev(`document.querySelectorAll('#iv-address').length`), 0, 'locked');
    const parties = await p.text('.inv-parties');
    assert.equal(parties.split(NAME).length, 3, 'both blocks are on the invoice');
    assert.ok(/IGST/.test(parties) && /IGST 18%/.test(await p.text('.inv-totals')));
    await fits('the invoice');
    await shot(p, 'invoice long addresses');
    if (shots) await p.pdf(path.join(shots, 'invoice-long-addresses.pdf'));
    assert.equal(await p.printedPages(), 1);
    await p.size(390, 844);
    await fits('the invoice on a phone');
    await shot(p, 'invoice long addresses phone');
    noErrors(p);
  },

  async 'Sales: credit notes and draft invoices'() {
    const p = await b.login('Manager');
    const NOTE = 'web check other';
    const row = (text) => p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(text)})).id = 'mine'`);

    const { today, customers, products } = await boss.api('/sales');
    const { invoiceId } = await boss.api('/invoices', { customerId: customers[0].id, invoiceDate: today, dueDate: today, items: [{ productId: products[0].id, qty: 0.5, rate: 38000 }] });
    const draftNo = (await sales('invoices', (i) => i.id === invoiceId))[0].invoice_no;
    await p.go('/sales/invoices?filter=Draft');
    await row(draftNo);
    await p.click('#mine');
    await p.until(`document.querySelector('.draft-stamp')`);
    await p.press('Issue invoice', MODAL, 2);
    await saved(p, 'Invoice issued');
    assert.equal((await sales('invoices', (i) => i.invoice_no === draftNo))[0].status, 'Unpaid');
    assert.equal(await at(p), '/sales/invoices?filter=Draft', 'the filter stays');

    await p.go('/sales/payments');
    await p.click('[data-menu="payments"]');
    await p.until(`document.querySelector('#sales-tab-menu')`);
    await shot(p, 'sales menu');
    await p.click('[data-go="credits"]');
    await p.settled();
    assert.equal(await at(p), '/sales/credits');
    await p.click('#sales-new');
    await p.fill('#cn-amt', 1000);
    await p.fill('#cn-reason', NOTE);
    assert.ok(/1,180\.00/.test(await p.text('.doc-total-row')));
    await p.press('Save credit note', MODAL, 2);
    await saved(p, 'created.');
    assert.equal((await sales('creditNotes', (n) => n.reason === NOTE)).length, 1);
    noErrors(p);
  },

  async 'Trucks: goods and HCl on one invoice, an extra bill for the same truck, and a payment'() {
    const p = await b.login('Manager');
    const vehicle = 'MH-12-WEB-9';
    const { dcId, dcNo } = await boss.api('/challans', { customerId: 5, dcDate: (await boss.api('/sales')).today, vehicleNo: vehicle, dispatch: true, items: [{ productId: 5, qty: 0.5, rate: 62000 }] });
    await p.go('/sales/invoices/new');
    await p.ev(`document.querySelector('.dl-prod').options[5].value`).then((v) => p.fill('.dl-prod', v)); // the longest name
    await p.fill('.dl-qty', 28.125);
    await shot(p, 'item table');
    const over = await p.ev(`(() => { const w = document.querySelector('.edit-table').closest('.table-wrap'); return w.scrollWidth - w.clientWidth; })()`);
    assert.ok(over <= 0, `the item table is ${over}px too wide`);
    const truck = async () => (await sales('trucks', (t) => t.dc_id === dcId))[0];
    const mark = async () => {
      await p.go('/sales/trucks');
      await p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('${vehicle}')).id = 'mine'`);
    };

    await mark();
    assert.ok((await p.text('#mine')).includes(dcNo) && /Not billed/.test(await p.text('#mine')));
    const cut = await p.ev(`(() => { const w = document.querySelector('#mine').closest('.table-wrap'); return w.scrollWidth - w.clientWidth; })()`);
    assert.ok(cut <= 0, `the buttons are cut off by ${cut}px`);
    await p.press('Bill goods', '#mine');
    await p.settled();
    assert.equal(await p.ev(`document.querySelectorAll('#d-add-charge').length`), 0);
    await p.click('#d-add-line');
    assert.ok(await p.ev(`document.querySelector('.dl-qty').readOnly && !document.querySelector('#d-lines tr:nth-child(2) .dl-qty').readOnly`), 'only the goods are fixed');
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 80);
    await p.press('Save & issue invoice', '#doc-form');
    await p.until(`document.querySelector('#d-error')`); // no rate yet
    await p.fill('#d-lines tr:nth-child(2) .dl-rate', 45.5);
    assert.ok(/0\.50 MT of goods/.test(await p.text('#d-totals')), 'kilograms are not added to the tonnes');
    const box = await p.ev(`document.querySelector('.dl-qty').offsetWidth`);
    assert.ok(box >= 70, `the quantity box is only ${box}px wide`);
    for (const [sel, v] of [['#bill-gstin', ''], ['#bill-state', 'Kerala'], ['#bill-name', 'Kochi office']]) await p.fill(sel, v);
    await shot(p, 'invoice form with HCl');
    await p.press('Save & issue invoice', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    assert.ok(/80 kg/.test(await p.text(MODAL)) && /0\.50 MT/.test(await p.text(MODAL)));
    near((await truck()).billed, (31000 + 3640) * 1.18, 'billed');

    await mark();
    await p.press('+ Extra bill', '#mine');
    await p.settled();
    assert.ok((await p.text(MAIN)).includes(vehicle));
    assert.deepEqual(await p.ev(`['#bill-name', '#bill-state'].map((x) => document.querySelector(x).value)`), ['Kochi office', 'Kerala'], 'starts like the invoice of the goods');
    await p.click('#d-add-line');
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 4000);
    await p.fill('#d-lines tr:nth-child(2) .dl-rate', 0.35);
    await p.press('Save & issue invoice', '#doc-form');
    await p.until(`/or remove the line/.test(document.querySelector('#d-error')?.innerText)`); // the empty HCl line is not dropped silently
    await p.click('#d-lines tr:nth-child(1) .dl-del');
    await shot(p, 'extra bill for a truck');
    await p.press('Save & issue invoice', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    const sheet = await p.text(MODAL);
    assert.ok(/4,000 L/.test(sheet) && sheet.includes(dcNo), `the invoice shows: ${sheet}`);
    assert.equal(await p.ev(`document.querySelectorAll('.inv-items tbody tr').length + document.querySelectorAll('#iv-return').length`), 1, 'one line, and nothing to return');
    assert.equal((await truck()).invoices.length, 2, 'one more invoice on the same truck');

    await mark();
    await p.press('Payment', '#mine');
    await p.press('Save payment', MODAL, 2);
    await saved(p, 'Payment recorded');
    assert.equal((await truck()).status, 'Partially paid');
    assert.equal(await at(p), '/sales/trucks');
    noErrors(p);
  },

  async 'Invoice items: HCl and water in the normal list, and a new item that is kept for later'() {
    const p = await b.login('Accountant');
    const names = () => p.ev(`[...document.querySelector('#d-lines tr:last-child .dl-prod').options].map((o) => o.text)`);
    await p.go('/sales/invoices/new');
    assert.ok((await names()).includes('Water') && (await names()).some((n) => /HCl/.test(n)));
    await p.fill('.dl-qty', 0.1);
    await p.click('#d-new-item');
    await p.press('Save item', '#item-form');
    await p.until(`document.querySelector('#item-form .form-error')`);
    for (const [sel, v] of [['#item-name', 'Web check solvent'], ['#item-unit', 'L'], ['#item-rate', 12.5]]) await p.fill(sel, v);
    await shot(p, 'new item');
    await p.press('Save item', '#item-form', 2);
    await saved(p, 'Item saved.');
    assert.equal((await sales('charges', (c) => c.name === 'Web check solvent')).length, 1);
    assert.deepEqual(await p.ev(`[...document.querySelectorAll('#d-lines tr')].map((r) => r.querySelector('.dl-prod').selectedOptions[0].text + ' ' + r.querySelector('.dl-qty').value + ' ' + r.querySelector('.dl-rate').value)`).then((x) => x[1]), 'Web check solvent  12.5');
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 40);
    await shot(p, 'invoice with a new item');
    await p.press('Save as draft', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    assert.ok(/Web check solvent[\s\S]*40 L/.test(await p.text(MODAL)));
    await p.go('/sales/invoices/new');
    assert.ok((await names()).includes('Web check solvent'), 'there for the next invoice');
    await p.go('/sales/challans/new');
    assert.ok(!(await names()).some((n) => /HCl|Water|solvent/.test(n)), 'a challan has only goods');
    noErrors(p);
  },

  async 'Diesel: received in litres, checked by QC, used on a batch as fuel, and shown in litres everywhere'() {
    const diesel = async () => (await boss.api('/inventory')).tanks.find((t) => t.category === 'diesel');
    const [{ poId }] = await boss.api('/purchase-orders', { lines: [{ supplierId: 2, material: 'Diesel', qty: 900, rate: 91.5 }] });
    const poItem = (await boss.api('/purchase-orders')).orders.find((o) => o.id === poId).items[0];
    const p = await b.login('Operator');
    await p.go('/purchases/receipts');
    await p.fill('#g-gross', 12525);
    await p.fill('#g-tare', 12400);
    await p.fill('#g-mat', 'Diesel');
    assert.equal(await p.ev(`document.querySelectorAll('#g-gross, #g-tare, #g-challan-qty, #g-net-mt').length`), 0, 'diesel is not weighed');
    assert.equal(await p.ev(`document.querySelector('#g-litres').value`), '', 'the weight did not become litres');
    const preview = await p.text('#stock-preview-box');
    assert.ok(/10,000 L/.test(preview) && !/MT/.test(preview), preview);
    await p.fill('#g-sup', 2);
    await p.fill('#g-challan', 'DIESEL-1');
    await p.fill('#g-vehicle', 'MH-43-1');
    await p.fill('#g-challan-litres', 510);
    await p.fill('#g-litres', 50000);
    await p.until(`/exceeds free space/.test(document.querySelector('#stock-preview-box').innerText)`);
    await p.mouse('#g-confirm-btn');
    await p.until(has('No tank has room for this load'));
    await p.fill('#g-litres', 500.5);
    assert.ok(/-9\.5 L \(-1\.9%\)/.test(await p.ev(`[...document.querySelectorAll('#grn-form input[readonly]')].map((i) => i.value).join(' ')`)), 'variance in litres');
    await shot(p, 'diesel receipt');
    await p.size(390, 844);
    assert.ok(await p.ev(`document.documentElement.scrollWidth - innerWidth`) <= 0, 'fits a phone');
    await shot(p, 'diesel receipt phone');
    await p.size(1360, 900);
    await p.mouse('#g-draft-btn', 2);
    await saved(p, 'saved as draft');
    assert.equal(await markDraft(p, 'Diesel'), 1);
    assert.ok((await p.ev(`document.querySelector('#mine').parentElement.innerText`)).includes('500.5 L'), 'the draft in litres');
    await p.mouse('#mine');
    await p.until(`document.querySelector('#g-delete-btn')`);
    assert.deepEqual(await p.ev(`[document.querySelector('#g-litres').value, document.querySelector('#g-challan-litres').value]`), ['500.5', '510']);
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    const [own, ...more] = await receiptsOf('DIESEL-1');
    assert.equal(more.length, 0, 'one receipt');
    assert.deepEqual([own.qty, own.unit], [500.5, 'L']);

    // The gate receives part of the order, at its rate.
    const gate = await b.login('Gatekeeper');
    await gate.fill('#g-po', poItem.id);
    assert.equal(await gate.ev(`document.querySelector('#g-litres').value`), '', 'nobody measured yet');
    await gate.fill('#g-challan-litres', 400);
    await gate.fill('#g-litres', 400);
    await gate.fill('#g-challan', 'DIESEL-PO');
    await gate.fill('#g-vehicle', 'MH-43-2');
    await gate.mouse('#g-confirm-btn');
    await saved(gate, 'sent to QC');
    assert.equal((await boss.api('/purchase-orders')).orders.find((o) => o.id === poId).items[0].under_qc_qty, 400);
    noErrors(gate);

    const lab = await b.login('QC');
    await lab.go('/qc/purchase');
    assert.ok(/ L of diesel received/.test(await lab.text(MAIN)), 'waiting litres are not in the MT');
    await lab.mouse(`[data-qc-open="${own.id}"]`);
    await lab.until(`document.querySelector('#qc-form')`);
    const review = await lab.text(MODAL);
    assert.ok(/500\.5 L/.test(review) && /510 L/.test(review) && !/MT/.test(review), review);
    await shot(lab, 'diesel qc');
    const before = (await diesel()).current_mt;
    await lab.upload('#qc-file', report);
    await lab.fill('#qc-remarks', 'clear');
    await lab.mouse('[data-qc-decision=Approved]');
    await saved(lab, 'approved');
    near((await diesel()).current_mt, before + 0.5005, 'in the tank');
    noErrors(lab);

    // On a batch it is fuel: a cost, but no weight.
    await p.go('/production?line=Line+2');
    assert.ok(!(await p.ev(`[...document.querySelectorAll('.inp-mat')].some((x) => x.value === 'Diesel')`)), 'no diesel row to start with');
    for (const [sel, v] of [['#b-grade', 'PMB 40'], ['#b-bit-temp', 170], ['#b-blend-temp', 180], ['#b-mix-time', 90], ['#b-bit-qty', 1]]) await p.fill(sel, v);
    await p.fill('.inp-qty', 40);
    const share = () => p.text('#auto-pct-label');
    const cost = () => p.text('#cost-total');
    const [shareBefore, costBefore] = [await share(), await cost()];
    await p.click('#add-chem-btn');
    await p.fill('#inputs-tbody tr:last-child .inp-mat', 'Diesel');
    await p.fill('#inputs-tbody tr:last-child .inp-qty', 60);
    await p.until(`document.querySelector('#fuel-note')`);
    assert.equal(await share(), shareBefore, 'the polymer % does not change');
    assert.notEqual(await cost(), costBefore, 'the cost does');
    await p.fill('.ct-capacity', 200);
    await p.fill('.ct-count', 5);
    await p.fill('#b-remarks', 'diesel batch');
    await shot(p, 'diesel batch');
    const [full] = [(await diesel()).current_mt];
    await p.mouse('#submit-batch-btn', 2);
    await saved(p, 'sent to QC');
    const [made] = await batchesOf('diesel batch');
    near(made.yield_pct, 96.15, 'yield without the diesel');
    near((await diesel()).current_mt, full - 0.06, 'the tank');
    noErrors(p);

    const m = await b.login('Manager');
    for (const address of ['/overview?d=overview', '/inventory', '/report']) {
      await m.go(address);
      const line = await m.ev(`[...document.querySelectorAll('.tank-item, .report-section tr')].find((x) => x.innerText.includes('Diesel tank')).innerText`);
      assert.ok(/[\d,.]+ L/.test(line) && !/MT/.test(line), `${address}: ${line}`);
      await shot(m, `diesel ${address.slice(1, 7)}`);
    }
    noErrors(m);
  },

  async 'The daily report: a receipt of the day, the day before, and on paper'() {
    await boss.api('/receipts', latex('REPORT-1'));
    const { grn_no: grnNo } = (await receiptsOf('REPORT-1'))[0];
    const m = await b.login('Manager');
    await m.go('/report');
    assert.ok((await m.text('.report-sheet')).includes(grnNo));
    await m.click('#rep-before');
    await m.until(`location.search.startsWith('?date=')`);
    await m.settled();
    assert.ok(!(await m.text('.report-sheet')).includes(grnNo), 'the day before');
    if (shots) await m.pdf(path.join(shots, 'daily-report.pdf'));
    const pages = await m.printedPages();
    assert.ok(pages >= 1 && pages <= 3, `${pages} printed pages`);
    noErrors(m);
  },

  async 'Production graph: curves, the figures of a day, and the same figures in the table'() {
    const p = await b.login('Manager');
    await p.go('/overview');
    const curves = `[...document.querySelectorAll('.trend path.recharts-curve')].filter((c) => c.getAttribute('stroke') !== 'none' && c.getAttribute('d')?.includes('C'))`;
    await p.until(`${curves}.length === 2`);
    await new Promise((done) => { setTimeout(done, 900); }); // the curves draw themselves
    await p.ev(`document.querySelector('.trend').scrollIntoView({ block: 'center' })`);
    await p.ev(`(() => { const r = document.querySelector('.trend .recharts-surface').getBoundingClientRect(); const at = { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; const w = document.querySelector('.trend .recharts-wrapper'); w.dispatchEvent(new MouseEvent('mouseover', at)); w.dispatchEvent(new MouseEvent('mousemove', at)); })()`);
    await p.until(`document.querySelector('.trend-tip')`);
    assert.ok(/MT Production[\s\S]*MT Bitumen consumed/.test(await p.text('.trend-tip')));
    await shot(p, 'production graph');
    await p.click('.trend summary');
    const table = await p.ev(`[...document.querySelectorAll('.trend-table tbody tr')].map((r) => [...r.cells].slice(1).map((c) => Number(c.innerText.replace(/,/g, ''))))`);
    const { metrics } = await boss.api('/overview');
    assert.equal(table.length, 30);
    metrics.toReversed().slice(1).forEach((m, i) => { // not today: other checks are making batches
      near(table[i + 1][0], m.production_mt, 'production');
      near(table[i + 1][1], m.bitumen_consumed_mt, 'bitumen');
    });
    noErrors(p);
  },

  async 'Dashboards: every widget, resize, reorder, rename, default and delete'() {
    const p = await b.login('Manager');
    // A layout saved while there were still "Orders to invoice" and "Diesel in stock" widgets opens without them.
    const { id: oldId } = await boss.api('/dashboards', { name: 'Old layout', widgets: [{ type: 'kpi-open-orders', size: 1 }, { type: 'kpi-diesel', size: 1 }, { type: 'kpi-overdue', size: 1 }] });
    await p.go(`/overview?d=${oldId}`);
    await p.until(`document.querySelector('.widget-body')`);
    assert.equal(await p.ev(`document.querySelectorAll('.widget-body').length`), 1);
    await p.click('#cd-edit');
    await p.click('#cd-delete');
    await p.press('Delete dashboard', MODAL);
    await saved(p, 'Dashboard deleted.');
    // The sales template has no removed widget in it either.
    await p.click('#dash-new');
    await p.ev(`document.querySelector('[name=nd-template][value=sales]').click()`);
    await p.fill('#nd-name', 'Sales template');
    await p.press('Create dashboard', MODAL);
    await saved(p, 'Dashboard created');
    await p.until(`document.querySelector('.widget-body')`);
    assert.equal(await p.ev(`document.querySelectorAll('.widget-body').length`), (await boss.api('/dashboards')).find((d) => d.name === 'Sales template').widgets.length);
    await p.click('#cd-edit');
    await p.click('#cd-delete');
    await p.press('Delete dashboard', MODAL);
    await saved(p, 'Dashboard deleted.');

    const dash = async () => (await boss.api('/dashboards')).find((d) => d.name.startsWith('Web check'));
    const sent = () => p.settled();
    await p.click('#dash-new');
    await p.ev(`document.querySelector('[name=nd-template][value=blank]').click()`);
    await p.press('Create dashboard', MODAL);
    await p.until(`document.querySelector('${MODAL} .form-error')`); // no name
    await p.fill('#nd-name', 'Web check');
    await p.press('Create dashboard', MODAL, 2);
    await saved(p, 'Dashboard created');
    assert.ok(await p.ev(`Boolean(document.querySelector('#cd-done') && document.querySelector('#cd-add-empty'))`), 'an empty dashboard opens for editing');
    await p.click('#cd-add');
    await p.ev(`document.querySelectorAll('.widget-lib input').forEach((x) => x.click())`);
    await p.click('#wl-add');
    await saved(p, 'widgets added.');
    const count = (await dash()).widgets.length;
    assert.ok(count >= 17, `${count} widgets`);
    await p.click('#cd-done');
    assert.equal(await p.ev(`[...document.querySelectorAll('.widget-body')].filter((w) => w.innerText.trim().length > 5 && !/could not load|undefined|NaN/.test(w.innerText)).length`), count, 'every widget shows its data');
    assert.ok(await p.ev(`[...document.querySelectorAll('.widget')].every((w) => w.scrollHeight <= w.clientHeight + 2)`), 'widgets fit their content');
    await shot(p, 'dashboard all widgets');

    const size = await p.ev(`document.querySelector('.widget').offsetWidth`);
    await p.drag('.widget .resize-handle', size + 14, 120);
    await sent();
    let first = (await dash()).widgets[0];
    assert.ok(first.size === 2 && first.h > 0, `resized to ${JSON.stringify(first)}`);
    await p.mouse('.widget .resize-handle', 2);
    await saved(p, 'Height set to auto-fit.');
    assert.equal((await dash()).widgets[0].h, 0);

    await p.click('#cd-edit');
    first = (await dash()).widgets[0].type;
    await p.click('[data-widx="0"] [data-move="1"]');
    await sent();
    assert.equal((await dash()).widgets[1].type, first);
    await p.ev(`{ const [from, to] = ['1', '3'].map((i) => document.querySelector('[data-widx="' + i + '"]')); const dataTransfer = new DataTransfer();
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })); fire(from, 'dragstart'); fire(to, 'dragover'); fire(to, 'drop'); fire(from, 'dragend'); }`);
    await sent();
    assert.equal((await dash()).widgets[3].type, first, 'dragged to the fourth place');
    await p.click('[data-widx="0"] [data-size="4"]');
    await p.click('[data-widx="1"] [data-remove]');
    await sent();
    assert.equal((await dash()).widgets[0].size, 4);
    assert.equal((await dash()).widgets.length, count - 1);
    await p.click('#cd-rename');
    await p.fill('#rn-name', 'Web check 2');
    await p.press('Save name', MODAL);
    await p.until(NO_MODAL);
    await sent();
    assert.equal((await dash()).name, 'Web check 2');
    assert.equal((await dash()).widgets.length, count - 1, 'renaming keeps the layout');
    await p.click('#cd-default');
    await saved(p, 'now opens first');
    const other = await b.login('Manager');
    assert.ok(/Web check 2/.test(await other.text('#main-content h2')), 'it opens first for the next sign-in');
    await other.click('[data-dash="overview"]');
    await other.settled();
    await other.click('#overview-default');
    await saved(other, 'Overview now opens first');
    await p.click('#cd-delete');
    await p.press('Delete dashboard', MODAL);
    await saved(p, 'Dashboard deleted.');
    assert.equal(await dash(), undefined);
    noErrors(p);
    noErrors(other);
  },

  async 'Uploads: a big photo is made smaller and stays right, and every other file arrives byte for byte'() {
    const lab = await b.login('QC');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-photo-'));
    // A photo of 3000 x 2250 with some noise, like a camera makes, red at the top and blue at the bottom.
    const made = (type) => lab.ev(`(() => { const c = document.createElement('canvas'); c.width = 3000; c.height = 2250; const g = c.getContext('2d');
      const d = g.createImageData(3000, 2250); for (let i = 0; i < d.data.length; i += 4) { const n = Math.random() * 24; const top = i < d.data.length / 2; d.data[i] = top ? 200 + n : 30 + n; d.data[i + 1] = 60 + n; d.data[i + 2] = top ? 30 + n : 200 + n; d.data[i + 3] = 255; }
      g.putImageData(d, 0, 0); return c.toDataURL('${type}', 0.95).split(',')[1]; })()`);
    const jpeg = Buffer.from(await made('image/jpeg'), 'base64');
    // The note a phone adds when it was held upright: turn the photo a quarter to the right.
    const turned = Buffer.concat([jpeg.subarray(0, 2), Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000' + '00000000', 'hex'), jpeg.subarray(2)]);
    const files = {
      'photo.jpg': turned, 'broken.jpg': jpeg.subarray(0, 700000).fill(7, 300), 'small.jpg': jpeg.subarray(0, 5000),
      'report.pdf': Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.from(Array.from({ length: 900000 }, (_, i) => (i * 7919) % 256))])
    };
    Object.entries(files).forEach(([name, bytes]) => fs.writeFileSync(path.join(dir, name), bytes));
    const decide = async (name, challanNo, { keep } = {}) => {
      await boss.api('/receipts', { ...latex(challanNo), material: 'Polymer' }); // not latex: the QC check measures that tank
      const [{ id }] = await receiptsOf(challanNo);
      await lab.go('/qc/purchase');
      await lab.click(`[data-qc-open="${id}"]`);
      await lab.upload('#qc-file', path.join(dir, name));
      await lab.until(`!document.querySelector('[data-qc-decision=Approved]').disabled`);
      if (keep) await lab.click('#upload-keep');
      const size = await lab.ev(`document.querySelector('#upload-size')?.innerText || ''`);
      if (name === 'photo.jpg' && !keep) { await sleep(300); await shot(lab, 'photo made smaller'); }
      await lab.fill('#qc-remarks', 'photo');
      await lab.press('Approve', '#qc-form');
      await lab.until(NO_MODAL);
      await lab.settled();
      const [{ file_name: savedName }] = await receiptsOf(challanNo);
      const stored = Buffer.from(await lab.ev(`fetch('/api/qc/${id}/file').then((r) => r.arrayBuffer()).then((a) => { let s = ''; new Uint8Array(a).forEach((x) => { s += String.fromCharCode(x); }); return btoa(s); })`), 'base64');
      return { size, savedName, stored };
    };
    const small = await decide('photo.jpg', 'PHOTO-1');
    assert.match(small.size, /MB → /);
    assert.equal(small.savedName, 'photo.jpg');
    assert.ok(small.stored.length < turned.length * 0.8, `${turned.length} → ${small.stored.length}`);
    const seen = await lab.ev(`createImageBitmap(new Blob([Uint8Array.from(atob('${small.stored.toString('base64')}'), (c) => c.charCodeAt(0))])).then((i) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
      const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [i.width, i.height, [...g.getImageData(100, 1200, 1, 1).data], [...g.getImageData(1800, 1200, 1, 1).data]]; })`);
    assert.deepEqual(seen.slice(0, 2), [1920, 2560], 'upright, and no smaller than needed');
    assert.ok(seen[3][0] > 150 && seen[3][2] < 100 && seen[2][2] > 150 && seen[2][0] < 100, `the colours are where they were: ${JSON.stringify(seen)}`);

    const kept = await decide('photo.jpg', 'PHOTO-2', { keep: true });
    assert.ok(kept.stored.equals(turned), 'Keep original: byte for byte');
    for (const [i, name] of ['report.pdf', 'broken.jpg', 'small.jpg'].entries()) {
      const { stored } = await decide(name, `PHOTO-${i + 3}`);
      assert.ok(stored.equals(files[name]), `${name}: byte for byte`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
    noErrors(lab);
  },

  async 'Broken connection: a save without an answer is saved once, also after loading the page again'() {
    const p = await b.login('Manager');
    const saves = (no) => sales('challans', (c) => c.vehicle_no === no);
    const fill = async (no) => { await p.go('/sales/challans/new'); await p.fill('.dl-qty', 0.1); await p.fill('#d-vehicle', no); };
    const lost = async () => {
      await p.network('unanswered');
      await p.press('Save as draft', '#doc-form');
      await p.until(`document.querySelector('#d-error')?.innerText.includes('will not be saved twice')`);
      await p.until(`document.querySelector('.connection-bar.down')`);
      assert.ok(await p.ev('window.lostAnswers') >= 2, 'it tried again by itself');
    };
    await fill('NET-1');
    await lost();
    await shot(p, 'lost connection');
    assert.equal(await p.ev(`document.querySelector('#d-vehicle').value`), 'NET-1');
    await p.network('ok');
    await p.until(`!document.querySelector('.connection-bar')`);
    await p.press('Save as draft', '#doc-form');
    await saved(p, 'saved as draft');
    assert.equal((await saves('NET-1')).length, 1, 'one challan, however often it was sent');

    await fill('NET-2');
    await lost();
    await p.reload(); // for example an impatient user, or a phone that was switched off
    await p.click('[data-kept="continue"]');
    assert.equal(await p.ev(`document.querySelector('#d-vehicle').value + document.querySelector('.dl-qty').value`), 'NET-20.1');
    await p.press('Save as draft', '#doc-form');
    await saved(p, 'saved as draft');
    assert.equal((await saves('NET-2')).length, 1);

    await fill('NET-3');
    await lost();
    await p.network('ok');
    await p.fill('#d-vehicle', 'NET-3B'); // changed after it was saved
    await p.press('Save as draft', '#doc-form');
    await p.until(`document.querySelector('#d-error')?.innerText.includes('${(await saves('NET-3'))[0].dc_no}')`);
    assert.equal((await saves('NET-3B')).length, 0);
    noErrors(p);
  },

  async 'Broken connection: nothing reaches the server, a slow save, and figures that cannot be refreshed'() {
    const p = await b.login('Manager');
    await p.go('/purchases/receipts');
    await p.fill('#g-sup', 1);
    await p.fill('#g-challan', 'NET-10');
    await p.fill('#g-vehicle', 'V');
    await p.network('off');
    await p.press('Save draft', '#grn-form');
    await p.until(has('will not be saved twice'));
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), 'NET-10');
    await p.network(4500);
    await p.until(`!document.querySelector('.connection-bar')`);
    await p.press('Save draft', '#grn-form');
    await p.until(`document.querySelector('.connection-bar.slow')`);
    await saved(p, 'saved as draft');
    assert.equal((await boss.api('/receipts/form')).drafts.filter((d) => d.challan_no === 'NET-10').length, 1);
    assert.equal(await p.ev(`document.querySelectorAll('.connection-bar, .kept-entry').length`), 0, 'a saved entry is not offered again');

    await p.network('ok');
    await p.go('/overview?d=overview');
    await p.network('off');
    await p.ev(`document.dispatchEvent(new Event('visibilitychange'))`);
    await p.until(has('could not be refreshed'));
    await shot(p, 'figures not refreshed');
    await p.network('ok');
    await p.until(`!document.body.innerText.includes('could not be refreshed')`);

    await p.network('off');
    await p.ev(`{ const e = document.querySelector('[data-page="qc"]'); e.click(); }`);
    await p.until(`document.querySelector('.connection-bar.down')`);
    await p.network('ok');
    await p.until(has('QC Dashboard'));
    await p.until(`document.querySelectorAll('#main-content table').length > 0`);
    noErrors(p);
  },

  async 'Unfinished entries: offered after a refresh to the same user only, and the sign-in can end in between'() {
    const p = await b.login('Manager');
    const forms = [
      ['/purchases/receipts', '#g-remarks'], ['/production?line=Line%202', '#b-remarks'], ['/sales/invoices/new', '#d-notes'], ['/purchases/bom/new', '#bom-desc']
    ];
    for (const [address, field] of forms) {
      await p.go(address);
      assert.equal(await p.ev(`document.querySelectorAll('.kept-entry').length`), 0, `${address}: nothing kept yet`);
      await p.fill(field, 'half done');
      await p.reload();
      assert.equal(await p.ev(`document.querySelector('${field}').value`), '', 'only offered, not filled in');
      await p.click('[data-kept="continue"]');
      assert.equal(await p.ev(`document.querySelector('${field}').value`), 'half done', address);
      if (field === '#g-remarks') await shot(p, 'unfinished entry');
      await p.reload();
      await p.click('[data-kept="discard"]');
      await p.reload();
      assert.equal(await p.ev(`document.querySelectorAll('.kept-entry').length`), 0, `${address}: discarded`);
    }

    await p.go('/sales/challans/new');
    await p.fill('.dl-qty', 0.1);
    await p.fill('#d-vehicle', 'NET-20');
    await p.ev(`fetch('/api/logout', { method: 'POST' })`);
    await p.press('Save as draft', '#doc-form');
    await p.until(`document.querySelector('.login-over #login-form')`);
    await shot(p, 'sign-in ended');
    assert.equal(await p.ev(`document.querySelector('#login-email').value`), 'manager@petrochem.in');
    await p.fill('#login-password', 'petro123');
    await p.click('#login-form [type=submit]');
    await p.until(`!document.querySelector('#login-form')`);
    assert.equal(await p.ev(`document.querySelector('#d-vehicle').value`), 'NET-20', 'still typed');
    await p.press('Save as draft', '#doc-form');
    await saved(p, 'saved as draft');
    assert.equal((await sales('challans', (c) => c.vehicle_no === 'NET-20')).length, 1);

    await p.go('/purchases/receipts');
    await p.fill('#g-remarks', 'from the manager');
    await p.ev(`fetch('/api/logout', { method: 'POST' })`);
    await p.click('[data-page="overview"]');
    await p.until(`document.querySelector('.login-over #login-form')`);
    await p.click('[data-demo-role="Operator"]');
    await p.click('#login-form [type=submit]');
    await p.until(`document.querySelector('#quick-receive')`);
    await p.go('/purchases/receipts');
    assert.equal(await p.ev(`document.querySelectorAll('.kept-entry').length`), 0, 'not offered to someone else');
    await p.click('#logout-btn');
    await p.until(`document.querySelector('#login-form')`);
    assert.equal(await p.ev(`Object.keys(localStorage).filter((k) => k.startsWith('erp-kept')).length`), 0, 'logging out removes them');
    noErrors(p);
  },

  // The last two run alone, because every other check needs the server and its data.
  async 'Restart: the server is killed while someone saves, and the entry is saved once'() {
    const p = await b.login('Manager');
    await p.go('/sales/challans/new');
    await p.fill('.dl-qty', 0.1);
    await p.fill('#d-vehicle', 'NET-30');
    const back = b.restart(2500);
    await p.press('Save as draft', '#doc-form');
    await p.until(`document.querySelector('#d-error')?.innerText.includes('will not be saved twice')`);
    await back;
    await p.until(`!document.querySelector('.connection-bar')`);
    await p.press('Save as draft', '#doc-form'); // still signed in
    await saved(p, 'saved as draft');
    assert.equal((await sales('challans', (c) => c.vehicle_no === 'NET-30')).length, 1);
    noErrors(p);
  },

  // It wipes everything the other checks work with.
  async 'Reset demo: the manager gets fresh sample data'() {
    await boss.click('#reset-db-btn');
    await saved(boss, 'Demo data rebuilt');
    assert.equal((await receiptsOf('OP-77')).length + (await receiptsOf('GATE-77')).length + (await receiptsOf('QC-1')).length, 0);
    assert.equal(boss.dialogs.length, 1, 'it asks first');
  }
};

let failed = 0;
const run = async ([name, check]) => {
  if (!name.includes(only)) return;
  const start = Date.now();
  try { await check(); console.log(`ok      ${name} (${((Date.now() - start) / 1000).toFixed(0)} s)`); }
  catch (err) { failed += 1; console.log(`FAILED  ${name}\n        ${String(err.stack || err).split('\n').slice(0, 8).join('\n        ')}`); }
};
try {
  const all = Object.entries(checks);
  // The two Sales checks measure the same tank, so they take turns.
  const inTurn = async (list) => { for (const check of list) await run(check); };
  const isSales = ([name]) => name.startsWith('Sales:');
  const together = all.slice(0, -2);
  await Promise.all([inTurn(together.filter(isSales)), ...together.filter((c) => !isSales(c)).map(run)]);
  await inTurn(all.slice(-2));
} finally {
  await b.close();
}
process.exit(failed ? 1 : 0);
