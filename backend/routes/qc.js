import express from 'express';
import { allow, everyone, qcRoles, qcStaff } from '../middleware/access.js';
import { saveOnce } from '../middleware/saveOnce.js';
import * as qc from '../controllers/qc.js';
import { MAX_FILE_MB } from '../storage/files.js';

const router = express.Router();
const readForm = express.raw({ type: 'multipart/form-data', limit: `${MAX_FILE_MB + 1}mb` });

router.get('/qc', qcStaff, qc.list);
router.get('/qc/counts', everyone, qc.counts);
router.get('/qc/:id/file', qcStaff, qc.report);
router.post('/qc/:id/decision', allow(...qcRoles), readForm, qc.readDecision, qc.storeReport, saveOnce(qc.decide));

export default router;
