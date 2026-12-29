// Finished products, and the extra items that can only be billed: HCl, water, and those people add on an invoice.
import { rows, row, run, transaction } from '../storage/db.js';
import { ITEM_UNITS } from '../../shared/plant.js';
import { fieldText } from './addresses.js';
import { round2 } from './common.js';

// Extra items sit in the products table under this category instead of a tank. Billing them moves no stock,
// because no tank holds them, and their quantities are never added to the tonnes.
export const CHARGE = 'charge';

const CHARGE_ITEMS = [
  ['HCL', 'Hydrochloric acid (HCl)', 'HCl', 'kg', '28061000'],
  ['WATER', 'Water', 'Water', 'L', '22019090']
];

export const getProducts = () => rows('SELECT * FROM products WHERE tank_category != ? ORDER BY id', [CHARGE]);
export const getChargeItems = () => rows('SELECT * FROM products WHERE tank_category = ? ORDER BY id', [CHARGE]);
export const isProduct = (id) => Boolean(row('SELECT 1 AS x FROM products WHERE id = ? AND tank_category != ?', [Number(id), CHARGE]));

/** Adds an item to the list every invoice chooses from. Without a rate, it is typed on each invoice. */
export function saveChargeItem(payload) {
  return transaction(() => {
    const name = fieldText(payload.name, 'Item: the name').replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the name of the item.');
    if (name.length > 80) throw new Error('The item name can have at most 80 characters.');
    const same = rows('SELECT name, grade FROM products').find((p) => [p.name, p.grade].some((x) => x.toLowerCase() === name.toLowerCase()));
    if (same) throw new Error(`${same.name} is already in the item list.`);
    if (!ITEM_UNITS.includes(payload.unit)) throw new Error('Select the unit of the item.');
    const rate = Number(fieldText(payload.rate, 'Item: the rate') || 0);
    if (!(Number.isFinite(rate) && rate >= 0)) throw new Error('The rate must be a number, 0 or more.');
    const hsn = fieldText(payload.hsn, 'Item: the HSN code');
    if (hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) throw new Error('The HSN / SAC code must have 4, 6 or 8 digits, or be left empty.');
    run("INSERT INTO products (code, name, line, grade, tank_category, unit, rate, hsn) VALUES ('', ?, '', ?, ?, ?, ?, ?)", [name, name, CHARGE, payload.unit, round2(rate), hsn]);
    const { id } = row('SELECT last_insert_rowid() AS id');
    run('UPDATE products SET code = ? WHERE id = ?', [`ITEM-${id}`, id]);
    return { itemId: id };
  });
}

// Every plant can bill these, so they are added to any database that does not have them yet.
// The rate is 0, so it has to be typed on the invoice.
export function ensureChargeItems() {
  CHARGE_ITEMS.filter(([code]) => !row('SELECT 1 AS x FROM products WHERE code = ?', [code])).forEach(([code, name, grade, unit, hsn]) => {
    run("INSERT INTO products (code, name, line, grade, tank_category, unit, rate, hsn) VALUES (?, ?, '', ?, ?, ?, 0, ?)", [code, name, grade, CHARGE, unit, hsn]);
  });
}
