import express from 'express';
import { batchReaders, manager, plantStaff } from '../middleware/access.js';
import * as batches from '../controllers/batches.js';

const router = express.Router();

router.get('/batches/form', plantStaff, batches.form);
router.get('/batches/:id', batchReaders, batches.show);
router.post('/batches', plantStaff, batches.save);
router.post('/batches/:id/reopen', manager, batches.reopen);

export default router;
