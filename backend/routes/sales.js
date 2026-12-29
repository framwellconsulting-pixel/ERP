import express from 'express';
import { accounts } from '../middleware/access.js';
import * as challans from '../controllers/challans.js';
import * as creditNotes from '../controllers/creditNotes.js';
import * as customers from '../controllers/customers.js';
import * as invoices from '../controllers/invoices.js';
import * as items from '../controllers/items.js';
import * as sales from '../controllers/sales.js';
import * as subscriptions from '../controllers/subscriptions.js';

const router = express.Router();

router.get('/sales', accounts, sales.show);
router.post('/customers', accounts, customers.save);
router.post('/items', accounts, items.save);

router.post('/challans', accounts, challans.save);
router.post('/challans/:id/status', accounts, challans.setStatus);
router.post('/challans/:id/addresses', accounts, challans.setAddresses);

router.get('/invoices/:id', accounts, invoices.show);
router.post('/invoices', accounts, invoices.create);
router.post('/invoices/:id/issue', accounts, invoices.issue);
router.post('/invoices/:id/addresses', accounts, invoices.setAddresses);
router.post('/payments', accounts, invoices.pay);

router.post('/returns', accounts, creditNotes.returnGoods);
router.post('/credit-notes', accounts, creditNotes.save);
router.post('/credit-notes/:id/apply', accounts, creditNotes.apply);
router.post('/credit-notes/:id/refund', accounts, creditNotes.refund);

router.post('/subscriptions', accounts, subscriptions.save);
router.post('/subscriptions/:id/status', accounts, subscriptions.setStatus);
router.post('/subscriptions/:id/invoice', accounts, subscriptions.invoice);

export default router;
