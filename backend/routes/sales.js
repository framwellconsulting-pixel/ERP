import express from 'express';
import { manager } from '../middleware/access.js';
import * as challans from '../controllers/challans.js';
import * as creditNotes from '../controllers/creditNotes.js';
import * as customers from '../controllers/customers.js';
import * as invoices from '../controllers/invoices.js';
import * as quotes from '../controllers/quotes.js';
import * as sales from '../controllers/sales.js';
import * as salesOrders from '../controllers/salesOrders.js';
import * as subscriptions from '../controllers/subscriptions.js';

const router = express.Router();

router.get('/sales', manager, sales.show);
router.post('/customers', manager, customers.save);

router.post('/quotes', manager, quotes.save);
router.post('/quotes/:id/status', manager, quotes.setStatus);
router.post('/quotes/:id/order', manager, quotes.convert);

router.post('/sales-orders', manager, salesOrders.save);
router.post('/sales-orders/:id/status', manager, salesOrders.setStatus);

router.post('/challans', manager, challans.save);
router.post('/challans/:id/status', manager, challans.setStatus);

router.get('/invoices/:id', manager, invoices.show);
router.post('/invoices', manager, invoices.create);
router.post('/invoices/:id/issue', manager, invoices.issue);
router.post('/payments', manager, invoices.pay);

router.post('/returns', manager, creditNotes.returnGoods);
router.post('/credit-notes', manager, creditNotes.save);
router.post('/credit-notes/:id/apply', manager, creditNotes.apply);
router.post('/credit-notes/:id/refund', manager, creditNotes.refund);

router.post('/subscriptions', manager, subscriptions.save);
router.post('/subscriptions/:id/status', manager, subscriptions.setStatus);
router.post('/subscriptions/:id/invoice', manager, subscriptions.invoice);

export default router;
