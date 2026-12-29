import express from 'express';
import { manager, overviewStaff } from '../middleware/access.js';
import * as dailyReport from '../controllers/dailyReport.js';
import * as dashboards from '../controllers/dashboards.js';

const router = express.Router();

router.get('/overview', overviewStaff, dashboards.overview);
router.get('/inventory', manager, dashboards.inventory);
router.get('/widgets', manager, dashboards.widgets);
router.get('/daily-report', manager, dailyReport.show);

router.get('/dashboards', manager, dashboards.list);
router.post('/dashboards', manager, dashboards.save);
router.post('/dashboards/default', manager, dashboards.setDefault);
router.delete('/dashboards/:id', manager, dashboards.remove);

export default router;
