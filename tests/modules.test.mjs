import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, DB_KEY, plantDate } from './helpers/testEnv.mjs';

async function initializedEnv(storage) {
  const env = createTestEnv(storage);
  await env.DB.init();
  return env;
}

const today = () => plantDate();

test('seeds BOMs, purchase orders, customers, sales orders and invoices that follow the plant history', async () => {
  const { DB } = await initializedEnv();
  assert.equal(DB.getBoms().length, 4);
  const pos = DB.getPurchaseOrders();
  assert.ok(pos.filter((p) => p.status === 'Received').length >= 10, 'past deliveries are received');
  assert.ok(pos.some((p) => ['Open', 'Partially received'].includes(p.status)), 'some orders are still open');
  const sales = DB.getSalesContext();
  assert.equal(sales.customers.length, 8);
  assert.ok(sales.orders.some((o) => ['Confirmed', 'Partially invoiced'].includes(o.status)));
  assert.ok(sales.invoices.length > 100);
  assert.ok(sales.invoices.some((i) => i.display_status === 'Paid'));
  assert.ok(sales.invoices.some((i) => i.display_status === 'Overdue'));

  // "Dispatched today" is what left the plant: today's challans, plus today's invoices that have no challan.
  const loads = sales.challans.filter((d) => ['Dispatched', 'Delivered', 'Invoiced'].includes(d.status) && d.dc_date === today())
    .map((d) => d.items.reduce((s, i) => s + i.qty, 0))
    .concat(sales.invoices.filter((i) => i.status !== 'Draft' && !i.dc_id && i.invoice_date === today()).map((i) => i.qty_mt));
  const summary = DB.getDashboardData('today').sales;
  assert.equal(summary.dispatchedTodayTrucks, loads.length);
  assert.equal(summary.dispatchedTodayMt, Math.round(loads.reduce((s, q) => s + q, 0) * 100) / 100);
});

test('BOM planner scales components, adds scrap, and nets off stock and open POs', async () => {
  const { DB } = await initializedEnv();
  const rs = DB.getBoms().find((b) => b.grade === 'RS');
  const bitumenStock = DB.getDashboardData('today').tanks.filter((t) => t.category === 'bitumen').reduce((s, t) => s + t.current_mt, 0);
  const bitumenOnOrder = DB.getOpenPoItems().filter((i) => i.material === 'Bitumen').reduce((s, i) => s + Math.max(0, i.qty - i.received_qty), 0);
  const round = (n) => Math.round(n * 100) / 100;

  const req = DB.planRequirements([{ bomId: rs.id, qty: 200 }]);
  const bitumen = req.find((r) => r.material === 'Bitumen');
  // 6.3 MT per 10 MT, 1% scrap -> 200 MT needs 127.26 MT
  assert.equal(bitumen.required, 127.26);
  assert.equal(bitumen.available, round(bitumenStock));
  assert.equal(bitumen.onOrder, round(bitumenOnOrder));
  assert.equal(bitumen.shortfall, round(Math.max(0, 127.26 - round(bitumenStock) - round(bitumenOnOrder))));
  const water = req.find((r) => r.material === 'Water');
  assert.equal(water.purchasable, false);
  // 180 kg * 20 * 1.02 = 3672
  assert.equal(req.find((r) => r.material === 'Emulsifier').required, 3672);

  // A spot receipt (no PO) waiting for QC counts as incoming, not as stock.
  assert.equal(DB.planRequirements([{ bomId: rs.id, qty: 400 }]).find((r) => r.material === 'Bitumen').underQc, 0);
  const tank = DB.getDashboardData('today').tanks.filter((t) => t.category === 'bitumen').sort((a, b) => a.current_mt - b.current_mt)[0];
  DB.saveReceipt({
    isConfirm: true, grnNo: DB.getGrnContext().nextGrnNo, lotNo: 'LOT-BIT-SPOT', material: 'Bitumen', supplierId: 2, challanNo: 'CH-S',
    vehicleNo: 'MH-43-S', challanQty: 5, grossKg: 17000, tareKg: 12000, rate: 49000, freight: 0, tax: 0, grade: 'VG-30', tempC: 150,
    certName: '', tankId: tank.id, remarks: ''
  });
  const big = DB.planRequirements([{ bomId: rs.id, qty: 400 }]).find((r) => r.material === 'Bitumen');
  assert.equal(big.underQc, 5);
  assert.equal(big.available, round(bitumenStock));
  assert.equal(big.shortfall, round(Math.max(0, 254.52 - round(bitumenStock) - round(bitumenOnOrder) - 5)));
});

test('validates and saves a new BOM with an auto number', async () => {
  const { DB } = await initializedEnv();
  assert.throws(() => DB.saveBom({ name: '', productId: 3, outputQty: 10, components: [] }), /Name is required/);
  assert.throws(() => DB.saveBom({
    name: 'Dup', productId: 3, outputQty: 10,
    components: [{ material: 'Acid', qty: 1 }, { material: 'Acid', qty: 2 }]
  }), /listed twice/);
  const result = DB.saveBom({
    name: 'SS-1 slow setting', productId: 3, outputQty: 10, description: '',
    components: [{ material: 'Bitumen', qty: 6, scrapPct: 1 }, { material: 'Emulsifier', qty: 120, scrapPct: 2 }]
  });
  assert.equal(result.bomNo, 'BOM-00005');
  const saved = DB.getBoms().find((b) => b.id === result.bomId);
  assert.equal(saved.components.length, 2);
  assert.ok(saved.costPerMt > 0);
});

test('creates POs per supplier from a plan, then a GRN against the PO line closes it', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const created = DB.createPurchaseOrders([
    { material: 'Polymer', qty: 1000, rate: 245, supplierId: 3 },
    { material: 'Acid', qty: 500, rate: 42, supplierId: 5 }
  ], { source: 'BOM plan', expectedDate: today() });
  assert.equal(created.length, 2);
  const poNos = created.map((c) => c.poNo);

  const polyItem = DB.getOpenPoItems().find((i) => i.material === 'Polymer' && poNos.includes(i.po_no));
  const tankBefore = DB.getDashboardData('today').tanks.find((t) => t.id === 4).current_mt;
  const grn = DB.saveReceipt({
    isConfirm: true, grnNo: DB.getGrnContext().nextGrnNo, lotNo: 'LOT-POL-TEST', material: 'Polymer', supplierId: 3,
    challanNo: 'CH-1', vehicleNo: 'GJ-01', challanQty: 1, grossKg: 13400, tareKg: 12400, rate: 245, freight: 0, tax: 0,
    grade: 'SBS Linear', tempC: 28, certName: '', tankId: 4, remarks: '', poItemId: polyItem.id
  });
  // Under QC: the PO line and the tank wait for the QC decision.
  let po = DB.getPurchaseOrders().find((p) => p.items.some((i) => i.id === polyItem.id));
  assert.equal(po.status, 'Open');
  assert.equal(DB.getDashboardData('today').tanks.find((t) => t.id === 4).current_mt, tankBefore);
  DB.decideQc({ role: 'QC', requestId: grn.qcRequestId, decision: 'Approved', remarks: 'MFI within spec', fileName: 'sbs.pdf' });
  po = DB.getPurchaseOrders().find((p) => p.items.some((i) => i.id === polyItem.id));
  assert.equal(po.status, 'Received');
  assert.equal(po.items[0].received_qty, 1000);
  assert.ok(Math.abs(DB.getDashboardData('today').tanks.find((t) => t.id === 4).current_mt - (tankBefore + 1)) < 1e-9);

  // A mismatched material is rejected and nothing is written
  const acidItem = DB.getOpenPoItems().find((i) => i.material === 'Acid' && poNos.includes(i.po_no));
  assert.throws(() => DB.saveReceipt({
    isConfirm: true, grnNo: DB.getGrnContext().nextGrnNo, lotNo: 'LOT-X', material: 'Latex', supplierId: 5,
    challanNo: 'CH-2', vehicleNo: 'MH', challanQty: 0.5, grossKg: 12900, tareKg: 12400, rate: 42, freight: 0, tax: 0,
    grade: 'Standard', tempC: 25, certName: '', qcResult: 'Accepted', tankId: 3, remarks: '', poItemId: acidItem.id
  }), /is for Acid/);
});

test('sales order converts to an invoice that applies GST and dispatches finished stock', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const { soId } = DB.saveSalesOrder({
    customerId: 2, orderDate: today(), expectedDate: today(), status: 'Confirmed',
    items: [{ productId: 5, qty: 10, rate: 62000 }]
  });
  const pmbBefore = DB.getDashboardData('today').tanks.find((t) => t.id === 6).current_mt;
  const inv = DB.createInvoice({
    customerId: 2, soId, invoiceDate: today(), dueDate: today(), items: [{ productId: 5, qty: 10, rate: 62000 }], issue: true
  });
  // Gujarat customer -> IGST 18%
  assert.equal(inv.totals.igst, 111600);
  assert.equal(inv.totals.cgst, 0);
  assert.equal(inv.totals.total, 731600);
  assert.equal(DB.getDashboardData('today').tanks.find((t) => t.id === 6).current_mt, pmbBefore - 10);
  assert.equal(DB.getSalesContext().orders.find((o) => o.id === soId).status, 'Invoiced');

  // Maharashtra customer -> CGST + SGST
  const intra = DB.computeTotals([{ qty: 1, rate: 100000 }], 'Maharashtra');
  assert.equal(intra.cgst, 9000);
  assert.equal(intra.sgst, 9000);

  // Payments: partial then full; overpayment rejected
  DB.recordPayment({ invoiceId: inv.invoiceId, amount: 300000, mode: 'NEFT' });
  assert.equal(DB.getInvoice(inv.invoiceId).status, 'Partially paid');
  assert.throws(() => DB.recordPayment({ invoiceId: inv.invoiceId, amount: 999999 }), /exceeds the balance/);
  DB.recordPayment({ invoiceId: inv.invoiceId, amount: 431600, mode: 'RTGS' });
  assert.equal(DB.getInvoice(inv.invoiceId).status, 'Paid');

  // Persists across reload
  const reloaded = await initializedEnv(env.storage);
  assert.equal(reloaded.DB.getInvoice(inv.invoiceId).payments.length, 2);
});

test('issuing an invoice beyond finished stock fails without side effects', async () => {
  const { DB } = await initializedEnv();
  const before = DB.getSalesContext().invoices.length;
  const emulsion = () => DB.getDashboardData('today').tanks.find((t) => t.id === 5).current_mt;
  const stock = emulsion();
  assert.throws(() => DB.createInvoice({
    customerId: 1, invoiceDate: today(), dueDate: today(), items: [{ productId: 1, qty: 500, rate: 38500 }], issue: true
  }), /Not enough finished emulsion/);
  assert.equal(DB.getSalesContext().invoices.length, before);
  assert.equal(emulsion(), stock);

  // A draft does not touch stock and can be issued later
  const draft = DB.createInvoice({
    customerId: 1, invoiceDate: today(), dueDate: today(), items: [{ productId: 1, qty: 5, rate: 38500 }], issue: false
  });
  assert.equal(emulsion(), stock);
  DB.issueInvoice(draft.invoiceId);
  assert.ok(Math.abs(emulsion() - (stock - 5)) < 1e-9);
});

test('custom dashboards save layouts, enforce unique names, and track the default', async () => {
  const env = await initializedEnv();
  const { DB } = env;
  const { id } = DB.saveDashboard({ name: 'Sales review', widgets: [{ type: 'kpi-receivables', size: 1 }, { type: 'chart-aging', size: 9, h: 31.6 }] });
  assert.throws(() => DB.saveDashboard({ name: 'sales review', widgets: [] }), /already exists/);
  assert.throws(() => DB.saveDashboard({ name: 'Overview', widgets: [] }), /built-in/);
  DB.setDefaultDashboard(id);

  const reloaded = await initializedEnv(env.storage);
  const [dash] = reloaded.DB.getDashboards();
  assert.equal(dash.is_default, 1);
  assert.deepEqual(dash.widgets, [{ type: 'kpi-receivables', size: 1, h: 0 }, { type: 'chart-aging', size: 4, h: 32 }]);

  const data = reloaded.DB.getWidgetData();
  assert.equal(data.sales.aging.length, 5);
  assert.ok(data.purchases.openPos.length >= 1);

  // Every widget in the library renders against real data
  const { WIDGETS } = reloaded.window.DashboardsUI;
  for (const [type, widget] of Object.entries(WIDGETS)) {
    assert.ok(widget.render(data).length > 0, type);
  }
});

test('an incomplete saved database is rebuilt with the full demo plant', async () => {
  const env = await initializedEnv();
  // A store missing the purchase, BOM and sales tables (as very old versions saved it).
  const store = env.storage;
  const snapshot = JSON.parse(Buffer.from(store.get(DB_KEY), 'base64').toString('utf8'));
  const legacy = ['tanks', 'suppliers', 'raw_material_lots', 'goods_receipts', 'production_batches', 'batch_materials', 'daily_metrics', 'summary_stats'];
  snapshot.ddl = snapshot.ddl.filter((d) => legacy.some((t) => d.includes(`TABLE ${t} `) || d.includes(`TABLE "${t}"`) || d.includes(`TABLE ${t}(`)));
  snapshot.tables = Object.fromEntries(Object.entries(snapshot.tables).filter(([t]) => legacy.includes(t)));
  assert.equal(snapshot.ddl.length, legacy.length);
  store.set(DB_KEY, Buffer.from(JSON.stringify(snapshot)).toString('base64'));

  const upgraded = await initializedEnv(store);
  assert.equal(upgraded.DB.getBoms().length, 4);
  assert.ok(upgraded.DB.getSalesContext().invoices.length > 100);
  assert.equal(upgraded.DB.getDashboardData('today').tanks.length, 6);
});

test('quotes convert to a sales order or an invoice, and cannot be converted twice', async () => {
  const { DB } = await initializedEnv();
  const ctx = DB.getSalesContext();
  assert.equal(ctx.quotes.length, 6);
  const { quoteId, quoteNo } = DB.saveQuote({
    customerId: 1, quoteDate: today(), expiryDate: today(), status: 'Sent', items: [{ productId: 2, qty: 5, rate: 39500 }]
  });
  assert.ok(quoteNo.startsWith(`QT-${plantDate().slice(0, 4)}-`));
  DB.setQuoteStatus(quoteId, 'Accepted');
  const so = DB.convertQuoteToOrder(quoteId);
  const quote = DB.getSalesContext().quotes.find((q) => q.id === quoteId);
  assert.equal(quote.status, 'Converted');
  assert.equal(quote.converted_to, so.soNo);
  assert.throws(() => DB.convertQuoteToOrder(quoteId), /already been converted/);

  const q2 = DB.saveQuote({ customerId: 1, quoteDate: today(), expiryDate: today(), items: [{ productId: 1, qty: 2, rate: 38500 }] });
  const inv = DB.createInvoice({ customerId: 1, quoteId: q2.quoteId, invoiceDate: today(), dueDate: today(), items: [{ productId: 1, qty: 2, rate: 38500 }], issue: false });
  assert.equal(DB.getSalesContext().quotes.find((q) => q.id === q2.quoteId).converted_to, inv.invoiceNo);
});

test('a delivery challan dispatches stock once; its invoice does not deduct again', async () => {
  const { DB } = await initializedEnv();
  const tank = () => DB.getDashboardData('today').tanks.find((t) => t.id === 6).current_mt;
  const { soId } = DB.saveSalesOrder({ customerId: 2, orderDate: today(), expectedDate: today(), status: 'Confirmed', items: [{ productId: 5, qty: 8, rate: 62000 }] });
  assert.throws(() => DB.saveChallan({ customerId: 2, soId, dcDate: today(), dispatch: true, items: [{ productId: 5, qty: 8, rate: 62000 }] }), /vehicle/);
  const before = tank();
  const dc = DB.saveChallan({ customerId: 2, soId, dcDate: today(), vehicleNo: 'GJ-01-AA-1', dispatch: true, items: [{ productId: 5, qty: 8, rate: 62000 }] });
  assert.equal(tank(), before - 8);

  // Quantity in the payload is ignored: the invoice bills what was dispatched, at the adjusted rate.
  const inv = DB.createInvoice({ customerId: 2, dcId: dc.dcId, invoiceDate: today(), dueDate: today(), items: [{ productId: 5, qty: 99, rate: 61000 }], issue: true });
  assert.equal(tank(), before - 8);
  assert.equal(inv.totals.subtotal, 8 * 61000);
  const ctx = DB.getSalesContext();
  assert.equal(ctx.challans.find((d) => d.id === dc.dcId).status, 'Invoiced');
  assert.equal(ctx.orders.find((o) => o.id === soId).status, 'Invoiced');
  assert.throws(() => DB.createInvoice({ customerId: 2, dcId: dc.dcId, invoiceDate: today(), dueDate: today(), items: [], issue: true }), /already invoiced/);

  // A draft challan can be dispatched later, or cancelled; a dispatched one cannot be cancelled.
  const draft = DB.saveChallan({ customerId: 1, dcDate: today(), vehicleNo: 'MH-1', items: [{ productId: 1, qty: 2, rate: 38500 }] });
  DB.setChallanStatus(draft.dcId, 'Dispatched');
  assert.throws(() => DB.setChallanStatus(draft.dcId, 'Cancelled'), /sales return/);
});

test('a sales return restocks, creates a GST credit note, and the credit can be applied or refunded', async () => {
  const { DB } = await initializedEnv();
  const inv = DB.createInvoice({ customerId: 1, invoiceDate: today(), dueDate: today(), items: [{ productId: 1, qty: 10, rate: 40000 }], issue: true });
  const emulsion = () => DB.getDashboardData('today').tanks.find((t) => t.id === 5).current_mt;
  const before = emulsion();
  assert.throws(() => DB.createSalesReturn({ invoiceId: inv.invoiceId, items: [{ productId: 1, qty: 11 }] }), /can still be returned/);
  const sr = DB.createSalesReturn({ invoiceId: inv.invoiceId, reason: 'Off-spec', restock: true, items: [{ productId: 1, qty: 2 }] });
  assert.equal(emulsion(), before + 2);
  // 2 MT x 40,000 + 18% GST (Maharashtra customer)
  assert.equal(sr.creditTotal, 94400);
  assert.equal(DB.getInvoice(inv.invoiceId).returnable[0].returnable, 8);

  DB.applyCreditNote({ cnId: sr.cnId, invoiceId: inv.invoiceId, amount: 50000 });
  let cn = DB.getSalesContext().creditNotes.find((n) => n.id === sr.cnId);
  assert.equal(cn.balance, 44400);
  assert.equal(DB.getInvoice(inv.invoiceId).status, 'Partially paid');
  assert.throws(() => DB.refundCreditNote({ cnId: sr.cnId, amount: 50000 }), /at most/);
  DB.refundCreditNote({ cnId: sr.cnId, amount: 44400 });
  cn = DB.getSalesContext().creditNotes.find((n) => n.id === sr.cnId);
  assert.equal(cn.status, 'Closed');
  assert.ok(DB.getSalesContext().payments.some((p) => p.mode === 'Credit note' && p.reference === sr.cnNo));

  // Manual credit note for an inter-state customer uses IGST
  const manual = DB.saveCreditNote({ customerId: 2, amount: 10000, reason: 'Rate difference' });
  assert.equal(manual.totals.igst, 1800);
});

test('partial dispatch leaves the sales order open with the remaining quantity', async () => {
  const { DB } = await initializedEnv();
  const { soId } = DB.saveSalesOrder({
    customerId: 3, orderDate: today(), expectedDate: today(), status: 'Confirmed',
    items: [{ productId: 1, qty: 12, rate: 38500 }, { productId: 3, qty: 4, rate: 37800 }]
  });
  const dc = DB.saveChallan({ customerId: 3, soId, dcDate: today(), vehicleNo: 'MH-08', dispatch: true, items: [{ productId: 1, qty: 5, rate: 38500 }] });
  DB.createInvoice({ customerId: 3, dcId: dc.dcId, invoiceDate: today(), dueDate: today(), items: [], issue: true });
  let so = DB.getSalesContext().orders.find((o) => o.id === soId);
  assert.equal(so.status, 'Partially invoiced');
  assert.deepEqual(Array.from(so.remaining, (r) => r.remaining), [7, 4]);

  // Invoicing the rest directly closes the order
  DB.createInvoice({ customerId: 3, soId, invoiceDate: today(), dueDate: today(), issue: true,
    items: [{ productId: 1, qty: 7, rate: 38500 }, { productId: 3, qty: 4, rate: 37800 }] });
  so = DB.getSalesContext().orders.find((o) => o.id === soId);
  assert.equal(so.status, 'Invoiced');
});

test('subscriptions bill on schedule as draft invoices and can be paused or cancelled', async () => {
  const { DB } = await initializedEnv();
  const seeded = DB.getSalesContext().subscriptions;
  assert.equal(seeded.length, 3);

  assert.throws(() => DB.saveSubscription({ customerId: 1, productId: 1, qty: 0, rate: 38000, frequency: 'Monthly', startDate: '2026-01-31' }), /Quantity/);
  const { subscriptionId, subNo } = DB.saveSubscription({
    customerId: 2, productId: 1, qty: 10, rate: 38000, frequency: 'Monthly', startDate: '2026-01-31', endDate: '2026-03-15'
  });
  assert.equal(subNo, 'SUB-00004');

  const stockBefore = DB.getSalesContext().finishedStock.finished_emulsion;
  const first = DB.generateSubscriptionInvoice(subscriptionId);
  const inv = DB.getInvoice(first.invoiceId);
  assert.equal(inv.status, 'Draft');
  assert.equal(inv.igst, 68400); // Gujarat customer: IGST 18% on 3,80,000
  assert.equal(DB.getSalesContext().finishedStock.finished_emulsion, stockBefore, 'drafts do not move stock');

  let sub = DB.getSalesContext().subscriptions.find((x) => x.id === subscriptionId);
  assert.equal(sub.next_date, '2026-02-28', 'month end is clamped');
  assert.equal(sub.invoice_count, 1);

  DB.setSubscriptionStatus(subscriptionId, 'Paused');
  assert.throws(() => DB.generateSubscriptionInvoice(subscriptionId), /active/);
  DB.setSubscriptionStatus(subscriptionId, 'Active');

  DB.generateSubscriptionInvoice(subscriptionId); // 28 Feb bill; next would be 31 Mar, past the end date
  sub = DB.getSalesContext().subscriptions.find((x) => x.id === subscriptionId);
  assert.equal(sub.status, 'Expired');
  assert.throws(() => DB.setSubscriptionStatus(subscriptionId, 'Cancelled'), /Cannot change/);
});
