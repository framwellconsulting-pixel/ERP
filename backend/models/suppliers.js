// Suppliers.
import { rows } from '../storage/db.js';

export const getSuppliers = () => rows('SELECT * FROM suppliers ORDER BY name');
