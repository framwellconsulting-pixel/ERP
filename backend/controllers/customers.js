import { saveCustomer } from '../models/customers.js';

export const save = (req, res) => res.json(saveCustomer(req.body));
