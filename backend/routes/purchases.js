import express from 'express';
import { accounts, manager, purchaseStaff, receivingStaff } from '../middleware/access.js';
import * as boms from '../controllers/boms.js';
import * as purchaseOrders from '../controllers/purchaseOrders.js';
import * as receipts from '../controllers/receipts.js';

const router = express.Router();

router.get('/receipts/form', receivingStaff, receipts.form);
router.post('/receipts', receivingStaff, receipts.save);
router.post('/receipts/:id/reopen', manager, receipts.reopen);
router.post('/receipts/:id/costs', accounts, receipts.correctCosts);
router.delete('/receipts/drafts/:id', receivingStaff, receipts.removeDraft);

router.get('/purchase-orders', purchaseStaff, purchaseOrders.list);
router.post('/purchase-orders', purchaseStaff, purchaseOrders.create);
router.post('/purchase-orders/:id/cancel', purchaseStaff, purchaseOrders.cancel);

router.get('/boms', purchaseStaff, boms.list);
router.post('/boms', purchaseStaff, boms.save);
router.post('/boms/plan', purchaseStaff, boms.plan);
router.delete('/boms/:id', purchaseStaff, boms.remove);

export default router;
