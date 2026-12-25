import express from 'express';
import { manager, plantStaff } from '../middleware/access.js';
import * as diesel from '../controllers/diesel.js';

const router = express.Router();

router.get('/diesel', plantStaff, diesel.show);
router.post('/diesel', plantStaff, diesel.save);
router.delete('/diesel/:id', manager, diesel.remove);

export default router;
