// Finished products, and the extra items that can only be billed: HCl, water, and those people add on an invoice.
import { rows, row, run, transaction } from '../storage/db.js';
import { ITEM_UNITS } from '../../shared/plant.js';
import { MAX, checkNumber, fieldText, isInUse, lineInfo, refuseInUse, round2 } from './common.js';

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

function checkHsn(value, what) {
  const hsn = fieldText(value, `${what}: the HSN code`);
  if (hsn && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) throw new Error('The HSN / SAC code must have 4, 6 or 8 digits, or be left empty.');
  return hsn;
}

const USED_IN = ['invoice_items', 'dc_items', 'so_items', 'quote_items', 'sr_items', 'boms', 'subscriptions'];
const isUsed = (p) => isInUse(USED_IN.map((table) => [table, 'product_id']), p.id)
  || Boolean(row('SELECT 1 AS x FROM production_batches WHERE line = ? AND grade = ? LIMIT 1', [p.line, p.grade]));

export function deleteProduct(id) {
  return transaction(() => {
    const product = row('SELECT * FROM products WHERE id = ? AND tank_category != ?', [Number(id), CHARGE]);
    if (!product) throw new Error('Product not found.');
    if (isUsed(product)) refuseInUse(product.name);
    run('DELETE FROM products WHERE id = ?', [product.id]);
    return { ok: true };
  });
}

/** Adds a product, which is a grade that one line makes, or changes the one with this id. Without a rate, it is typed on each invoice. */
export function saveProduct(payload) {
  return transaction(() => {
    const old = payload.id ? row('SELECT * FROM products WHERE id = ? AND tank_category != ?', [Number(payload.id), CHARGE]) : null;
    if (payload.id && !old) throw new Error('Product not found.');
    const line = lineInfo(payload.line);
    if (!line) throw new Error('Select the line that makes the product.');
    const [name, grade] = [[payload.name, 'The product name', 80], [payload.grade, 'The grade', 40]].map(([value, what, max]) => {
      const text = fieldText(value, what, max).replace(/\s+/g, ' ');
      if (!text) throw new Error(`${what} is missing.`);
      return text;
    });
    if (old && (old.line !== line.id || old.grade !== grade) && isUsed(old)) throw new Error(`${old.name} is already used, so its line and grade cannot be changed.`);
    const taken = [name, grade].map((x) => x.toLowerCase());
    const same = rows('SELECT name, grade FROM products WHERE id IS NOT ?', [old?.id ?? null]).find((p) => [p.name, p.grade].some((x) => taken.includes(x.toLowerCase())));
    if (same) throw new Error(`There is already a product ${same.name} with the grade ${same.grade}. Use another name and grade.`);
    const rate = round2(checkNumber(payload.rate, 'The rate', MAX.rate));
    const hsn = checkHsn(payload.hsn, 'Product');
    if (old) {
      run('UPDATE products SET name = ?, line = ?, grade = ?, tank_category = ?, rate = ?, hsn = ? WHERE id = ?', [name, line.id, grade, line.output, rate, hsn, old.id]);
      return { productId: old.id };
    }
    run("INSERT INTO products (code, name, line, grade, tank_category, unit, rate, hsn) VALUES ('', ?, ?, ?, ?, 'MT', ?, ?)", [name, line.id, grade, line.output, rate, hsn]);
    const { id } = row('SELECT last_insert_rowid() AS id');
    run('UPDATE products SET code = ? WHERE id = ?', [`PROD-${id}`, id]);
    return { productId: id };
  });
}

/** Adds an item to the list every invoice chooses from. Without a rate, it is typed on each invoice. */
export function saveChargeItem(payload) {
  return transaction(() => {
    const name = fieldText(payload.name, 'Item: the name').replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the name of the item.');
    if (name.length > 80) throw new Error('The item name can have at most 80 characters.');
    const same = rows('SELECT name, grade FROM products').find((p) => [p.name, p.grade].some((x) => x.toLowerCase() === name.toLowerCase()));
    if (same) throw new Error(`${same.name} is already in the item list.`);
    if (!ITEM_UNITS.includes(payload.unit)) throw new Error('Select the unit of the item.');
    const rate = checkNumber(payload.rate, 'The rate', MAX.rate);
    const hsn = checkHsn(payload.hsn, 'Item');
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
