import express from 'express';
import { manager } from '../middleware/access.js';
import { saveOnce } from '../middleware/saveOnce.js';
import * as plantSetup from '../controllers/plantSetup.js';

const router = express.Router();

router.get('/plant-setup', manager, plantSetup.show);
router.post('/tanks', manager, saveOnce(plantSetup.tank));
router.post('/products', manager, saveOnce(plantSetup.product));
router.post('/materials', manager, saveOnce(plantSetup.material));
router.post('/suppliers', manager, saveOnce(plantSetup.supplier));
router.delete('/tanks/:id', manager, saveOnce(plantSetup.removeTank));
router.delete('/products/:id', manager, saveOnce(plantSetup.removeProduct));
router.delete('/materials/:id', manager, saveOnce(plantSetup.removeMaterial));
router.delete('/suppliers/:id', manager, saveOnce(plantSetup.removeSupplier));

export default router;
