import express from 'express';
import { accounts } from '../middleware/access.js';
import { saveOnce } from '../middleware/saveOnce.js';
import * as challans from '../controllers/challans.js';
import * as creditNotes from '../controllers/creditNotes.js';
import * as customers from '../controllers/customers.js';
import * as invoices from '../controllers/invoices.js';
import * as items from '../controllers/items.js';
import * as sales from '../controllers/sales.js';
import * as subscriptions from '../controllers/subscriptions.js';

const router = express.Router();

router.get('/sales', accounts, sales.show);
router.post('/customers', accounts, saveOnce(customers.save));
router.post('/items', accounts, saveOnce(items.save));

router.post('/challans', accounts, saveOnce(challans.save));
router.post('/challans/:id/status', accounts, saveOnce(challans.setStatus));
router.post('/challans/:id/addresses', accounts, saveOnce(challans.setAddresses));

router.get('/invoices/:id', accounts, invoices.show);
router.post('/invoices', accounts, saveOnce(invoices.create));
router.post('/invoices/:id/issue', accounts, saveOnce(invoices.issue));
router.post('/invoices/:id/addresses', accounts, saveOnce(invoices.setAddresses));
router.post('/payments', accounts, saveOnce(invoices.pay));

router.post('/returns', accounts, saveOnce(creditNotes.returnGoods));
router.post('/credit-notes', accounts, saveOnce(creditNotes.save));
router.post('/credit-notes/:id/apply', accounts, saveOnce(creditNotes.apply));
router.post('/credit-notes/:id/refund', accounts, saveOnce(creditNotes.refund));

router.post('/subscriptions', accounts, saveOnce(subscriptions.save));
router.post('/subscriptions/:id/status', accounts, saveOnce(subscriptions.setStatus));
router.post('/subscriptions/:id/invoice', accounts, saveOnce(subscriptions.invoice));

export default router;
