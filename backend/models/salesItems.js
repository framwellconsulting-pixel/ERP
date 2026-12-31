// Product lines, which every sales document has: checking them and taking the goods out of the tanks.
import { rows, row, run } from '../storage/db.js';
import { LINES, MAX, checkNumber, fieldText, round2, round3 } from './common.js';
import { CHARGE, isProduct } from './products.js';

// The free text on a challan or invoice.
export const documentText = ({ vehicleNo, driver, notes }) => ({
  vehicleNo: fieldText(vehicleNo, 'The vehicle number', 30), driver: fieldText(driver, 'The driver', 60), notes: fieldText(notes, 'The notes', 300)
});

export function productsOf(items) {
  const products = {};
  items.forEach((it) => { products[it.productId] = row('SELECT * FROM products WHERE id = ?', [it.productId]); });
  return products;
}

export const itemsWithProduct = (table, fk, id) => rows(
  `SELECT i.*, p.name AS product_name, p.grade, p.code, p.tank_category FROM ${table} i LEFT JOIN products p ON p.id = i.product_id WHERE ${fk} = ? ORDER BY i.id`,
  [id]
);

/** The lines that are goods from the tanks, without HCl and water. */
export const goodsOf = (items) => items.filter((it) => isProduct(it.productId));

// The product lines of any sales document: quantities to the kilogram, rates to the paisa.
// charges: HCl and water are allowed. Only invoices have them.
export function cleanDocItems(items, { charges = false } = {}) {
  const clean = (items || []).filter((it) => it.productId).map((it) => ({ productId: Number(it.productId), qty: round3(it.qty), rate: round2(it.rate) }));
  if (!clean.some((it) => it.qty !== 0)) throw new Error('Add at least one product line with a quantity.');
  clean.forEach((it) => {
    const product = row('SELECT grade, tank_category FROM products WHERE id = ?', [it.productId]);
    if (!product) throw new Error('A line has an unknown product.');
    if (product.tank_category === CHARGE && !charges) throw new Error(`${product.grade} can only be billed on an invoice.`);
    if (!(it.qty > 0)) throw new Error(`Enter a quantity above 0 for ${product.grade}, or remove the line.`);
    if (!(it.rate > 0)) throw new Error(`Enter a rate above ₹ 0 for ${product.grade}.`);
    checkNumber(it.qty, `The quantity of ${product.grade}`, product.tank_category === CHARGE ? MAX.otherQty : MAX.goodsMt);
    checkNumber(it.rate, `The rate of ${product.grade}`, MAX.rate);
  });
  return clean;
}

// Invoices and returns are matched to what was delivered by product, so a product has one rate per document.
export function checkOneRate(items) {
  const rates = {};
  items.forEach((it) => {
    if (rates[it.productId] !== undefined && rates[it.productId] !== it.rate) {
      const { grade } = row('SELECT grade FROM products WHERE id = ?', [it.productId]);
      throw new Error(`${grade} is on two lines at different rates. Use one rate, or a separate document for the other rate.`);
    }
    rates[it.productId] = it.rate;
  });
}

export function applyStockDeduction(items, products) {
  const byCategory = {};
  items.forEach((it) => {
    const cat = products[it.productId].tank_category;
    if (cat === CHARGE) return;
    byCategory[cat] = (byCategory[cat] || 0) + Number(it.qty);
  });
  Object.entries(byCategory).forEach(([cat, qty]) => {
    // From the fullest tank first; the rest from the next one.
    const tanks = rows('SELECT * FROM tanks WHERE category = ? ORDER BY current_mt DESC, id', [cat]);
    const available = tanks.reduce((s, t) => s + t.current_mt, 0);
    if (available + 1e-9 < qty) {
      const label = LINES.find((l) => l.output === cat)?.name || 'goods';
      const waiting = row(
        `SELECT COALESCE(SUM(b.finished_qty_mt), 0) AS q FROM qc_requests q JOIN production_batches b ON b.id = q.ref_id
           JOIN tanks t ON t.id = b.output_tank_id
          WHERE q.kind = 'production' AND q.status = 'Pending' AND q.stock_posted = 0 AND t.category = ?`, [cat]).q;
      const qcNote = waiting > 0 ? ` Another ${waiting.toFixed(2)} MT is waiting for QC approval.` : '';
      throw new Error(`Not enough finished ${label} in stock: ${qty.toFixed(2)} MT needed, ${available.toFixed(2)} MT available.${qcNote}`);
    }
    let left = qty;
    tanks.forEach((tank, i) => {
      const take = i === tanks.length - 1 ? left : Math.min(left, tank.current_mt);
      if (take > 0) run('UPDATE tanks SET current_mt = current_mt - ? WHERE id = ?', [take, tank.id]);
      left -= take;
    });
  });
}
