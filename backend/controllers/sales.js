import { getSalesContext } from '../models/sales.js';

export const show = (req, res) => res.json(getSalesContext());
