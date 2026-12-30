import express from 'express';
import { batchReaders, manager, plantStaff } from '../middleware/access.js';
import { saveOnce } from '../middleware/saveOnce.js';
import * as batches from '../controllers/batches.js';

const router = express.Router();

router.get('/batches/form', plantStaff, batches.form);
router.get('/batches/:id', batchReaders, batches.show);
router.post('/batches', plantStaff, saveOnce(batches.save));
router.post('/batches/:id/reopen', manager, saveOnce(batches.reopen));

export default router;
