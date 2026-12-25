import express from 'express';
import { everyone, plantStaff } from '../middleware/access.js';
import * as batches from '../controllers/batches.js';

const router = express.Router();

router.get('/batches/form', plantStaff, batches.form);
router.get('/batches/:id', everyone, batches.show);
router.post('/batches', plantStaff, batches.save);

export default router;
