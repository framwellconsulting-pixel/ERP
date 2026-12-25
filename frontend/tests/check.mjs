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
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a}, expected ${b}`);

const b = await launch();
const boss = await b.login('Manager'); // only asks the server, to see what was really saved
const receiptsOf = async (challanNo) => (await boss.api('/qc')).purchase.filter((r) => r.challan_no === challanNo);
const batchesOf = async (remarks) => (await boss.api('/qc')).production.filter((r) => r.source_remarks === remarks);
const tankMt = async (id) => (await boss.api('/inventory')).tanks.find((t) => t.id === id).current_mt;
const sales = async (list, test) => (await boss.api('/sales'))[list].filter(test);

const latex = (challanNo) => ({
  isConfirm: true, material: 'Latex', supplierId: 5, challanNo, vehicleNo: 'V', challanQty: 0.1, grossKg: 12500, tareKg: 12400,
  rate: 200, freight: 0, tax: 0, grade: 'Standard', tempC: null, certName: '', tankId: 3, remarks: ''
});
async function pmbBatch(remarks) {
  const form = await boss.api('/batches/form?line=Line%202');
  const bitumen = form.tanks.filter((t) => t.category === 'bitumen').sort((x, y) => y.current_mt - x.current_mt)[0];
  return {
    isSubmit: true, line: 'Line 2', grade: 'PMB 40', outputTankId: form.tanks.find((t) => t.category === 'finished_pmb').id, bitumenTankId: bitumen.id, bitumenQty: 1,
    bitumenTemp: 175, soapPh: 0, blendTemp: 180, mixTime: 90, finishedQty: 0.9, startTime: '', endTime: '', remarks, items: []
  };
}

const checks = {
  async 'Every page opens, on a computer and on a phone'() {
    const p = await b.login('Manager');
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases', 'qc', 'sales', 'diesel', 'report']);
    const pages = [
      '/overview', '/production?line=Line+1', '/production?line=Line+2', '/purchases/receipts', '/purchases/bom', '/purchases/bom/new', '/purchases/orders', '/qc/purchase', '/qc/production?filter=all', '/inventory', '/diesel', '/report',
      ...['customers', 'quotes', 'subscriptions', 'orders', 'challans', 'trucks', 'invoices', 'returns', 'payments', 'credits', 'quotes/new', 'orders/new', 'challans/new', 'invoices/new'].map((x) => `/sales/${x}`)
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
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases', 'diesel']);
    assert.ok(!/₹/.test(await p.text(MAIN)), 'nothing left over from the manager');
    await p.ev(`fetch('/api/logout', { method: 'POST' })`); // the session ends while the page is open
    await p.click('[data-page="purchases"]');
    await p.until(`document.querySelector('#login-form')`);
  },

  async 'Operator: page access, overview without costs, receipt and batch saved once on a double-click'() {
    const p = await b.login('Operator');
    assert.deepEqual(await menu(p), ['overview', 'production', 'purchases', 'diesel']);
    assert.equal(await p.ev(`document.querySelectorAll('#reset-db-btn, .dash-switcher').length`), 0, 'no reset button and no custom dashboards');
    assert.ok(!/₹|cost|invoice|overdue/i.test(await p.text(MAIN)), 'no prices or sales');
    for (const address of ['/sales/orders', '/qc/purchase', '/inventory', '/report', '/nothing']) {
      await p.go(address);
      assert.equal(await at(p), '/overview', `${address} is closed to operators`);
    }

    await p.go('/purchases/receipts');
    await p.fill('#g-mat', 'Latex');
    for (const [sel, v] of [['#g-challan', 'OP-77'], ['#g-vehicle', 'MH-12-1'], ['#g-challan-qty', '0.125'], ['#g-gross', 12525], ['#g-tare', 12400]]) await p.fill(sel, v);
    assert.equal(await p.ev(`document.querySelector('#g-net-mt').value`), '0.125');
    await p.mouse('#g-draft-btn', 2);
    await saved(p, 'saved as draft');
    assert.equal(await p.ev(`document.querySelectorAll('[data-open-draft]').length`), 1, 'one draft');
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), '', 'the form starts again');
    await p.mouse('[data-open-draft]');
    await p.until(`document.querySelector('#g-delete-btn')`);
    assert.equal(await p.ev(`document.querySelector('#g-challan').value`), 'OP-77');
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    assert.equal((await receiptsOf('OP-77')).length, 1, 'one receipt');
    assert.equal((await p.api('/receipts/form')).drafts.length, 0);

    await p.go('/production?line=Line+1');
    await p.mouse('#submit-batch-btn');
    assert.equal((await batchesOf('op batch')).length, 0);
    await p.fill('#b-grade', 'RS');
    await p.fill('#b-bit-qty', 2);
    await p.fill('#b-fin-qty', 2.5);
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
    assert.deepEqual(await p.ev(`['#b-grade', '#b-bit-qty', '#b-fin-qty', '#b-remarks', '.inp-qty'].map((s) => document.querySelector(s).value)`), ['RS', '2', '2.5', 'op batch', '1500']);
    await p.go('/overview');
    assert.ok(/Running/.test(await p.text(MAIN)), 'the line runs while its draft is open');
    await p.go('/production');
    assert.ok(await p.ev(`Boolean(document.querySelector('#cancel-draft-btn'))`), 'the draft is still open after looking at another page');
    await p.fill('#b-fin-qty', 20);
    await p.mouse('#submit-batch-btn');
    await p.until(has('is more than the raw material used'));
    assert.equal(await p.ev(`document.querySelector('#b-bit-qty').value`), '2', 'a refused save keeps what was typed');
    await p.fill('#b-fin-qty', 2.5);
    await p.mouse('#submit-batch-btn', 2);
    await saved(p, 'sent to QC');
    assert.equal((await batchesOf('op batch')).length, 1, 'one batch');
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

  async 'Purchases: orders, planner, receiving against an order, bills of materials'() {
    const p = await b.login('Manager');
    const orders = async (notes) => (await boss.api('/purchase-orders')).orders.filter((o) => o.notes === notes);
    await p.go('/purchases/orders');
    await p.click('#po-new-btn');
    await p.fill('.po-qty', 3);
    await p.fill('#po-form input[type=text]', 'web check');
    await p.press('Create purchase order', '#po-form', 2);
    await saved(p, 'created.');
    const [po] = await orders('web check');
    assert.equal((await orders('web check')).length, 1, 'one order');
    assert.equal(po.items[0].qty, 3);

    await p.go(`/purchases/receipts?po=${po.items[0].id}`);
    assert.equal(await p.ev(`document.querySelector('#g-remarks').value`), `Against ${po.po_no}`);
    await p.fill('#g-challan', 'PO-1');
    await p.fill('#g-vehicle', 'MH-1');
    await p.ev(`{ const s = document.querySelector('#g-tank'); window.tankIds = [...s.options].map((o) => o.value); }`);
    const roomy = (await boss.api('/inventory')).tanks.filter((t) => t.category === 'bitumen').sort((x, y) => (y.capacity_mt - y.current_mt - y.under_qc_mt) - (x.capacity_mt - x.current_mt - x.under_qc_mt))[0];
    await p.fill('#g-tank', roomy.id);
    await p.mouse('#g-confirm-btn', 2);
    await saved(p, 'sent to QC');
    const [receipt] = await receiptsOf('PO-1');
    assert.equal(receipt.po_no, po.po_no);
    near(receipt.net_mt, 3, 'net weight filled in from the order');

    await p.go('/purchases/orders');
    await p.click('#po-new-btn');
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

  async 'Sales: order, challan, invoice, payment, return and credit, each saved once'() {
    const p = await b.login('Manager');
    const NOTE = 'web check chain';
    const mine = async (list) => sales(list, (d) => d.notes === NOTE);

    await p.go('/sales/orders/new');
    await p.press('Save & confirm', '#doc-form');
    await p.until(`document.querySelector('#d-error')`); // no quantity yet
    await p.click('#d-new-cust');
    await p.fill('#c-name', 'Web Check Roads');
    await p.fill('#c-state', 'Gujarat');
    await p.press('Save customer', MODAL, 2);
    await saved(p, 'Customer saved.');
    assert.equal(await p.ev(`document.querySelector('#d-customer').selectedOptions[0].textContent`), 'Web Check Roads', 'the new customer is chosen');
    assert.ok(/IGST 18%/.test(await p.text('#d-totals')));
    await p.fill('.dl-qty', 1.125);
    await p.fill('#d-notes', NOTE);
    await p.press('Save & confirm', '#doc-form', 2);
    await saved(p, 'confirmed.');
    const [so, ...moreOrders] = await mine('orders');
    assert.equal(moreOrders.length, 0);
    assert.equal(so.items[0].qty, 1.125);

    await p.go(`/sales/challans/new?so=${so.id}`);
    await p.mouse('#d-draft', 2); // no vehicle yet
    await saved(p, 'saved as draft.');
    const [dc] = await mine('challans');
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

    await p.go(`/sales/orders/${so.id}`);
    assert.ok(/Edit SO-/.test(await p.text(MAIN)));
    await p.go(`/sales/invoices/new?dc=${dc.id}`);
    assert.ok(await p.ev(`document.querySelector('.dl-qty').readOnly && document.querySelector('#d-customer').disabled`), 'what was dispatched cannot be changed');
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
    assert.ok(await p.ev(NO_MODAL), 'the invoice does not open again by itself');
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

  async 'Sales: quotes, subscriptions, credit notes, draft invoices and cancelling'() {
    const p = await b.login('Manager');
    const NOTE = 'web check other';
    const row = (text) => p.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(${JSON.stringify(text)})).id = 'mine'`);
    const quote = async () => (await sales('quotes', (q) => q.notes === NOTE))[0];

    await p.go('/sales/quotes/new');
    await p.fill('.dl-qty', 2);
    await p.click('#d-add-line');
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 1);
    await p.fill('#d-notes', NOTE);
    await p.mouse('#d-draft', 2);
    await saved(p, 'saved as draft.');
    await p.go(`/sales/quotes/${(await quote()).id}`);
    await p.click('#d-lines tr:nth-child(2) .dl-del');
    await p.press('Save & mark as sent', '#doc-form');
    await saved(p, 'marked as sent.');
    assert.equal((await quote()).items.length, 1);
    await row((await quote()).quote_no);
    await p.press('Accepted', '#mine');
    await saved(p, 'marked accepted.');
    await row((await quote()).quote_no);
    await p.press('Convert to sales order', '#mine', 2);
    await saved(p, 'converted to SO-');
    assert.equal((await quote()).status, 'Converted');
    await p.go(`/sales/quotes/${(await quote()).id}`);
    await p.until(has('no longer open for this action'));
    await p.until(`location.pathname === '/sales/quotes'`);

    const orderNo = (await quote()).converted_to;
    await p.go('/sales/orders');
    await row(orderNo);
    const order = async () => (await sales('orders', (o) => o.so_no === orderNo))[0];
    if ((await order()).status === 'Draft') {
      await p.press('Confirm', '#mine');
      await saved(p, 'confirmed.');
      await row(orderNo);
    }
    await p.press('Cancel', '#mine');
    await p.press('Cancel order', MODAL);
    await saved(p, 'cancelled.');
    assert.equal((await order()).status, 'Cancelled');

    const sub = async () => (await sales('subscriptions', (x) => x.notes === NOTE))[0];
    await p.go('/sales/subscriptions');
    await p.click('#sales-new');
    await p.press('Save subscription', MODAL);
    await p.until(`document.querySelector('${MODAL} .form-error')`); // no customer yet
    await p.ev(`document.querySelector('#s-cust').options[1].value`).then((v) => p.fill('#s-cust', v));
    await p.fill('#s-qty', 0.5);
    await p.fill('#s-notes', NOTE);
    await p.press('Save subscription', MODAL, 2);
    await saved(p, 'saved.');
    await row((await sub()).sub_no);
    await p.press('Create invoice', '#mine', 2);
    await saved(p, 'Draft invoice');
    assert.equal((await sub()).invoice_count, 1, 'one invoice');
    await row((await sub()).sub_no);
    await p.press('Pause', '#mine');
    await saved(p, 'paused.');
    await row((await sub()).sub_no);
    await p.press('Cancel', '#mine');
    await p.press('Cancel subscription', MODAL);
    await saved(p, 'cancelled.');
    assert.equal((await sub()).status, 'Cancelled');

    const draftNo = (await sub()).last_invoice.invoice_no;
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
    await p.click('#d-add-charge');
    assert.ok(await p.ev(`document.querySelector('.dl-qty').readOnly && !document.querySelector('#d-lines tr:nth-child(2) .dl-qty').readOnly`), 'only the goods are fixed');
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 80);
    await p.press('Save & issue invoice', '#doc-form');
    await p.until(`document.querySelector('#d-error')`); // no rate yet
    await p.fill('#d-lines tr:nth-child(2) .dl-rate', 45.5);
    assert.ok(/0\.50 MT of goods/.test(await p.text('#d-totals')), 'kilograms are not added to the tonnes');
    const box = await p.ev(`document.querySelector('.dl-qty').offsetWidth`);
    assert.ok(box >= 70, `the quantity box is only ${box}px wide`);
    await shot(p, 'invoice form with HCl');
    await p.press('Save & issue invoice', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    assert.ok(/80 kg/.test(await p.text(MODAL)) && /0\.50 MT/.test(await p.text(MODAL)));
    near((await truck()).billed, (31000 + 3640) * 1.18, 'billed');

    await mark();
    await p.press('+ HCl / water', '#mine');
    await p.settled();
    assert.ok((await p.text(MAIN)).includes(vehicle));
    await p.fill('#d-lines tr:nth-child(2) .dl-qty', 4000);
    await p.fill('#d-lines tr:nth-child(2) .dl-rate', 0.35); // the empty HCl line is left out
    await shot(p, 'extra bill for a truck');
    await p.press('Save & issue invoice', '#doc-form', 2);
    await p.until(`document.querySelector('.invoice-sheet')`);
    assert.ok(/4,000 L/.test(await p.text(MODAL)) && (await p.text(MODAL)).includes(dcNo));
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

  async 'Diesel: received, used, refused and deleted; and the daily report on paper'() {
    const p = await b.login('Operator');
    const stock = async () => (await boss.api('/diesel')).summary.stock;
    const before = await stock();
    await p.go('/diesel');
    await p.fill('#dz-kind', 'Received');
    await p.fill('#dz-litres', 250.5);
    await p.fill('#dz-details', 'Web check bill');
    await p.press('Save entry', '#diesel-form', 2);
    await saved(p, 'Diesel entry saved');
    near(await stock(), before + 250.5, 'saved once');
    await p.fill('#dz-kind', 'Used');
    await p.fill('#dz-litres', 999999);
    await p.fill('#dz-details', 'Web check use');
    await p.press('Save entry', '#diesel-form');
    await p.until(has('not enough diesel'));
    assert.equal(await p.ev(`document.querySelector('#dz-details').value`), 'Web check use', 'a refused save keeps what was typed');
    await p.fill('#dz-litres', 50);
    await p.press('Save entry', '#diesel-form');
    await p.until(has('Web check use'));
    await p.settled();
    near(await stock(), before + 200.5, 'stock');
    assert.ok(!(await p.text(MAIN)).includes('Delete'), 'only the manager deletes');
    noErrors(p);

    const m = await b.login('Manager');
    await m.go('/diesel');
    await m.ev(`[...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes('Web check use')).id = 'mine'`);
    await m.press('Delete', '#mine');
    await m.press('Delete entry', MODAL, 2);
    await saved(m, 'Entry deleted.');
    near(await stock(), before + 250.5, 'back in stock');
    await m.go('/overview?d=overview');
    assert.ok(/Diesel in stock/i.test(await m.text(MAIN)));

    await m.go('/report');
    assert.ok((await m.text('.report-sheet')).includes('Web check bill'));
    await m.click('#rep-before');
    await m.until(`location.search.startsWith('?date=')`);
    await m.settled();
    assert.ok(!(await m.text('.report-sheet')).includes('Web check bill'), 'the day before');
    if (shots) await m.pdf(path.join(shots, 'daily-report.pdf'));
    const pages = await m.printedPages();
    assert.ok(pages >= 1 && pages <= 3, `${pages} printed pages`);
    noErrors(m);
  },

  async 'Dashboards: every widget, resize, reorder, rename, default and delete'() {
    const p = await b.login('Manager');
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
    assert.ok(count >= 18, `${count} widgets`);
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

  // Last and alone, because it wipes everything the other checks work with.
  async 'Reset demo: the manager gets fresh sample data'() {
    await boss.click('#reset-db-btn');
    await saved(boss, 'Demo data rebuilt');
    assert.equal((await receiptsOf('OP-77')).length + (await receiptsOf('QC-1')).length, 0);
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
  await Promise.all(all.slice(0, -1).map(run));
  await run(all.at(-1));
} finally {
  await b.close();
}
process.exit(failed ? 1 : 0);
