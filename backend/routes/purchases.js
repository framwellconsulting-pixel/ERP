import express from 'express';
import { accounts, manager, purchaseStaff, receivingStaff } from '../middleware/access.js';
import { saveOnce } from '../middleware/saveOnce.js';
import * as boms from '../controllers/boms.js';
import * as purchaseOrders from '../controllers/purchaseOrders.js';
import * as receipts from '../controllers/receipts.js';

const router = express.Router();

router.get('/receipts/form', receivingStaff, receipts.form);
router.post('/receipts', receivingStaff, saveOnce(receipts.save));
router.post('/receipts/:id/reopen', manager, saveOnce(receipts.reopen));
router.post('/receipts/:id/costs', accounts, saveOnce(receipts.correctCosts));
router.delete('/receipts/drafts/:id', receivingStaff, saveOnce(receipts.removeDraft));

router.get('/purchase-orders', purchaseStaff, purchaseOrders.list);
router.post('/purchase-orders', purchaseStaff, saveOnce(purchaseOrders.create));
router.post('/purchase-orders/:id/cancel', purchaseStaff, saveOnce(purchaseOrders.cancel));

router.get('/boms', purchaseStaff, boms.list);
router.post('/boms', purchaseStaff, saveOnce(boms.save));
router.post('/boms/plan', purchaseStaff, boms.plan);
router.delete('/boms/:id', purchaseStaff, saveOnce(boms.remove));

export default router;
