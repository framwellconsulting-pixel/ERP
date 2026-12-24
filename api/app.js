// The API: one address per action. It checks who is asking, then calls the business rules.
import express from 'express';
import * as rules from './rules/index.js';
import { login, logout, userOf } from './auth.js';
import { MAX_FILE_MB, deleteAllFiles, deleteFile, saveFile, sendFile } from './files.js';

const EVERYONE = ['Manager', 'Operator', 'QC'];
const PLANT = ['Manager', 'Operator'];
const QC = ['Manager', 'QC'];
const MANAGER = ['Manager'];

// Prices are removed on the server, so they never reach a browser that may not show them.
const COST_FIELDS = new Set(['rate', 'cost', 'landed_rate', 'landed_cost_per_unit', 'total_raw_cost', 'cost_per_mt', 'freight', 'non_claimable_tax']);
function withoutCosts(value) {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !COST_FIELDS.has(key)).map(([key, v]) => [key, withoutCosts(v)]));
}
const forRole = (user, data) => (user.role === 'Manager' ? data : withoutCosts(data));

function overview({ query, user }) {
  const { sales, ...plant } = rules.getDashboardData(query.range || 'today');
  const data = { ...plant, qc: rules.qcPendingCounts() };
  return user.role === 'Manager' ? { ...data, sales, dashboards: rules.getDashboards() } : withoutCosts(data);
}

// The report is stored first and the decision second; if the decision is refused, the file goes again.
async function decideQc({ params, form, user }) {
  const report = form.get('file');
  const fileName = report instanceof File ? report.name.trim() : '';
  const file = fileName ? saveFile(fileName, Buffer.from(await report.arrayBuffer())) : {};
  try {
    return rules.decideQc({
      ...file, fileName, requestId: params.id, decision: form.get('decision'), remarks: form.get('remarks'), decidedBy: user.name, role: user.role
    });
  } catch (err) {
    deleteFile(file.fileKey);
    throw err;
  }
}

// [method, address, who, what]
const ROUTES = [
  ['get', '/overview', PLANT, overview],
  ['get', '/inventory', MANAGER, () => rules.getInventory()],

  ['get', '/dashboards', MANAGER, () => rules.getDashboards()],
  ['post', '/dashboards', MANAGER, ({ body, user }) => rules.saveDashboard({ ...body, createdBy: user.name })],
  ['post', '/dashboards/default', MANAGER, ({ body }) => rules.setDefaultDashboard(body.id)],
  ['delete', '/dashboards/:id', MANAGER, ({ params }) => rules.deleteDashboard(params.id)],
  ['get', '/widgets', MANAGER, () => rules.getWidgetData()],

  ['get', '/batches/form', PLANT, ({ query }) => rules.getBatchContext(query.line || 'Line 1', query.draftId || null)],
  ['get', '/batches/:id', EVERYONE, ({ params, user }) => forRole(user, rules.getBatchDetails(params.id))],
  ['post', '/batches', PLANT, ({ body, user }) => rules.saveBatch({ ...body, operatorName: user.name })],

  ['get', '/receipts/form', PLANT, ({ query }) => rules.getGrnContext(query.draftId || null)],
  ['post', '/receipts', PLANT, ({ body, user }) => rules.saveReceipt({ ...body, receivedBy: user.name })],
  ['delete', '/receipts/drafts/:id', PLANT, ({ params }) => rules.deleteReceiptDraft(params.id)],

  ['get', '/purchase-orders', PLANT, () => ({
    orders: rules.getPurchaseOrders(),
    boms: rules.getBoms(),
    suppliers: rules.getSuppliers(),
    rates: Object.fromEntries(rules.MATERIALS.map((m) => [m.name, rules.latestPurchaseRate(m.name)]))
  })],
  ['post', '/purchase-orders', PLANT, ({ body }) => rules.createPurchaseOrders(body.lines, body.meta)],
  ['post', '/purchase-orders/:id/cancel', PLANT, ({ params }) => rules.cancelPurchaseOrder(params.id)],

  ['get', '/boms', PLANT, () => ({
    boms: rules.getBoms(),
    products: rules.getProducts(),
    suppliers: rules.getSuppliers(),
    nextBomNo: rules.nextBomNo(),
    rates: Object.fromEntries(rules.MATERIALS.map((m) => [m.name, rules.latestRate(m.name)]))
  })],
  ['post', '/boms', PLANT, ({ body }) => rules.saveBom(body)],
  ['post', '/boms/plan', PLANT, ({ body }) => rules.planRequirements(body.lines)],
  ['delete', '/boms/:id', PLANT, ({ params }) => rules.deleteBom(params.id)],

  ['get', '/qc', QC, ({ user }) => forRole(user, { ...rules.getQcRequests(), counts: rules.qcPendingCounts() })],
  ['get', '/qc/counts', EVERYONE, () => rules.qcPendingCounts()],

  ['get', '/sales', MANAGER, () => rules.getSalesContext()],
  ['post', '/customers', MANAGER, ({ body }) => rules.saveCustomer(body)],
  ['post', '/quotes', MANAGER, ({ body }) => rules.saveQuote(body)],
  ['post', '/quotes/:id/status', MANAGER, ({ params, body }) => rules.setQuoteStatus(params.id, body.status)],
  ['post', '/quotes/:id/order', MANAGER, ({ params, user }) => rules.convertQuoteToOrder(params.id, user.name)],
  ['post', '/sales-orders', MANAGER, ({ body, user }) => rules.saveSalesOrder({ ...body, createdBy: user.name })],
  ['post', '/sales-orders/:id/status', MANAGER, ({ params, body }) => rules.setSalesOrderStatus(params.id, body.status)],
  ['post', '/challans', MANAGER, ({ body }) => rules.saveChallan(body)],
  ['post', '/challans/:id/status', MANAGER, ({ params, body }) => rules.setChallanStatus(params.id, body.status, { vehicleNo: body.vehicleNo })],
  ['get', '/invoices/:id', MANAGER, ({ params }) => rules.getInvoice(params.id)],
  ['post', '/invoices', MANAGER, ({ body }) => rules.createInvoice(body)],
  ['post', '/invoices/:id/issue', MANAGER, ({ params }) => rules.issueInvoice(params.id)],
  ['post', '/payments', MANAGER, ({ body }) => rules.recordPayment(body)],
  ['post', '/returns', MANAGER, ({ body }) => rules.createSalesReturn(body)],
  ['post', '/credit-notes', MANAGER, ({ body }) => rules.saveCreditNote(body)],
  ['post', '/credit-notes/:id/apply', MANAGER, ({ params, body }) => rules.applyCreditNote({ ...body, cnId: params.id })],
  ['post', '/credit-notes/:id/refund', MANAGER, ({ params, body }) => rules.refundCreditNote({ ...body, cnId: params.id })],
  ['post', '/subscriptions', MANAGER, ({ body }) => rules.saveSubscription(body)],
  ['post', '/subscriptions/:id/status', MANAGER, ({ params, body }) => rules.setSubscriptionStatus(params.id, body.status)],
  ['post', '/subscriptions/:id/invoice', MANAGER, ({ params }) => rules.generateSubscriptionInvoice(params.id)],

  ['post', '/demo/reset', MANAGER, () => {
    const result = rules.resetDemo();
    deleteAllFiles(); // QC reports belong to the QC records that were just wiped
    return result;
  }]
];

// Set by the server only. Without this, a request could back-date a document or mark an invoice as paid.
function cleanBody(body) {
  const { createdAt, amountPaid, ...rest } = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return rest;
}

function allow(who) {
  return (req, res, next) => {
    req.user = userOf(req);
    if (!req.user) res.status(401).json({ error: 'Please sign in again.' });
    else if (!who.includes(req.user.role)) res.status(403).json({ error: 'Your login does not have access to this.' });
    else next();
  };
}

export function createApp({ demo = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // the web server in front, on the same machine, handles HTTPS
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const json = express.json({ limit: '1mb' });

  api.get('/me', (req, res) => res.json({ user: userOf(req), demo }));
  api.post('/login', json, login);
  api.post('/logout', logout);
  api.get('/qc/:id/file', allow(QC), (req, res) => {
    const file = rules.getQcFile(req.params.id);
    if (!file?.file_key || !sendFile(res, file.file_key, file.file_name)) res.status(404).json({ error: 'No copy of this file is stored.' });
  });

  // The report file and the remarks arrive together, as a normal web form.
  api.post('/qc/:id/decision', allow(QC), express.raw({ type: 'multipart/form-data', limit: `${MAX_FILE_MB + 1}mb` }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw Object.assign(new Error('Not a form'), { status: 400 });
    const form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData()
      .catch(() => { throw Object.assign(new Error('Not a form'), { status: 400 }); });
    res.json(await decideQc({ params: req.params, form, user: req.user }));
  });

  for (const [method, address, who, action] of ROUTES) {
    api[method](address, allow(who), json, (req, res) => {
      res.json(action({ params: req.params, query: req.query, user: req.user, body: cleanBody(req.body) }));
    });
  }
  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  app.use('/api', (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large') return res.status(413).json({ error: `The file is too large. Attach a file of ${MAX_FILE_MB} MB or less.` });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: 'The request could not be read.' });
    // The rules refuse with a plain Error written for the user. Anything else is a fault in the program.
    if (err.constructor === Error && !err.code) return res.status(400).json({ error: err.message });
    console.error(`${req.method} ${req.originalUrl.split('?')[0]}`, err);
    return res.status(500).json({ error: 'Something went wrong on the server, so nothing was saved. Try again.' });
  });
  return app;
}
