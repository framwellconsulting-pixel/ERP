// Every address of the API: who may use it (middleware/access.js), then the controller that answers.
import express from 'express';
import { manager, readJson } from '../middleware/access.js';
import * as auth from '../controllers/auth.js';
import * as demo from '../controllers/demo.js';
import { backupStatus } from '../storage/backups.js';
import { row } from '../storage/db.js';
import dashboards from './dashboards.js';
import plantSetup from './plantSetup.js';
import production from './production.js';
import purchases from './purchases.js';
import qc from './qc.js';
import sales from './sales.js';

const router = express.Router();

router.get('/health', (req, res) => res.json({ ok: Boolean(row('SELECT 1 AS x')) })); // asked by a browser that lost the connection
router.get('/me', auth.me);
router.post('/login', readJson, auth.login);
router.post('/logout', auth.logout);
router.post('/demo/reset', manager, demo.reset);

router.get('/backups', manager, (req, res) => res.json(backupStatus()));

router.use(dashboards, plantSetup, production, purchases, qc, sales);

export default router;
