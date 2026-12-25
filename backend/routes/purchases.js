import express from 'express';
import { plantStaff } from '../middleware/access.js';
import * as boms from '../controllers/boms.js';
import * as purchaseOrders from '../controllers/purchaseOrders.js';
import * as receipts from '../controllers/receipts.js';

const router = express.Router();

router.get('/receipts/form', plantStaff, receipts.form);
router.post('/receipts', plantStaff, receipts.save);
router.delete('/receipts/drafts/:id', plantStaff, receipts.removeDraft);

router.get('/purchase-orders', plantStaff, purchaseOrders.list);
router.post('/purchase-orders', plantStaff, purchaseOrders.create);
router.post('/purchase-orders/:id/cancel', plantStaff, purchaseOrders.cancel);

router.get('/boms', plantStaff, boms.list);
router.post('/boms', plantStaff, boms.save);
router.post('/boms/plan', plantStaff, boms.plan);
router.delete('/boms/:id', plantStaff, boms.remove);

export default router;
