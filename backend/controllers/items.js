import { saveChargeItem } from '../models/products.js';

export const save = (req, res) => res.json(saveChargeItem(req.body));
