// Finished products, and the extra items that can only be billed: HCl and water.
import { rows, row, run } from '../storage/db.js';

// Extra items sit in the products table under this category instead of a tank. Billing them moves no stock,
// because the batch already used them, and their quantities (kg, L) are never added to the tonnes.
export const CHARGE = 'charge';

const CHARGE_ITEMS = [
  ['HCL', 'Hydrochloric acid (HCl)', 'HCl', 'kg', '28061000'],
  ['WATER', 'Water', 'Water', 'L', '22019090']
];

export const getProducts = () => rows('SELECT * FROM products WHERE tank_category != ? ORDER BY id', [CHARGE]);
export const getChargeItems = () => rows('SELECT * FROM products WHERE tank_category = ? ORDER BY id', [CHARGE]);
export const isProduct = (id) => Boolean(row('SELECT 1 AS x FROM products WHERE id = ? AND tank_category != ?', [Number(id), CHARGE]));

// Every plant can bill these, so they are added to any database that does not have them yet.
// The rate is 0, so it has to be typed on the invoice.
export function ensureChargeItems() {
  CHARGE_ITEMS.filter(([code]) => !row('SELECT 1 AS x FROM products WHERE code = ?', [code])).forEach(([code, name, grade, unit, hsn]) => {
    run("INSERT INTO products (code, name, line, grade, tank_category, unit, rate, hsn) VALUES (?, ?, '', ?, ?, ?, 0, ?)", [code, name, grade, CHARGE, unit, hsn]);
  });
}
