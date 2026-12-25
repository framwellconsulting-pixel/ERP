// Finished products.
import { rows } from '../storage/db.js';

export const getProducts = () => rows('SELECT * FROM products ORDER BY id');
