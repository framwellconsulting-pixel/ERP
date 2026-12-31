// Bills of materials, and planning what to buy from them.
import { rows, row, run, transaction } from '../storage/db.js';
import { MATERIALS, MAX, checkNumber, fieldText, materialInfo, nextDocNo, nowStamp, round2 } from './common.js';
import { latestRate, latestPurchaseRate, availableStock, underQcSpotQty, onOrderQty } from './stock.js';
import { isProduct } from './products.js';

export const nextBomNo = () => nextDocNo('boms', 'bom_no', 'BOM-', 0, 5);

export function getBoms() {
  return rows(
    `SELECT b.*, p.name AS product_name, p.grade, p.line, p.code AS product_code
       FROM boms b LEFT JOIN products p ON p.id = b.product_id
      WHERE b.status = 'Active' ORDER BY b.id`
  ).map((bom) => {
    const components = rows('SELECT * FROM bom_components WHERE bom_id = ? ORDER BY id', [bom.id])
      .map((c) => ({ ...c, rate: latestRate(c.material) }));
    const materialCost = components.reduce((s, c) => s + c.qty * (1 + c.scrap_pct / 100) * c.rate, 0);
    const missingRates = components.filter((c) => !(c.rate > 0) && materialInfo(c.material).purchasable).map((c) => c.material);
    return { ...bom, components, missingRates, materialCost, costPerMt: bom.output_qty > 0 ? materialCost / bom.output_qty : 0 };
  });
}

function insertBomComponents(bomId, components) {
  components.forEach((c) => {
    run(
      'INSERT INTO bom_components (bom_id, material, qty, unit, scrap_pct) VALUES (?,?,?,?,?)',
      [bomId, c.material, Number(c.qty), materialInfo(c.material).unit, Number(c.scrapPct) || 0]
    );
  });
}

export function insertBom({ bomNo, name, productId, outputQty, description, components, createdAt }) {
  run(
    'INSERT INTO boms (bom_no, name, product_id, output_qty, output_unit, description, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [bomNo, name, Number(productId), Number(outputQty), 'MT', description || '', 'Active', createdAt || nowStamp()]
  );
  const bomId = row('SELECT last_insert_rowid() AS id').id;
  insertBomComponents(bomId, components);
  return bomId;
}

function validateBom(payload) {
  if (!fieldText(payload.name, 'The name', 80)) throw new Error('Name is required.');
  fieldText(payload.description, 'The description', 500);
  if (!isProduct(payload.productId)) throw new Error('Select an item to produce.');
  if (!(checkNumber(payload.outputQty, 'The quantity', MAX.orderMt) > 0)) throw new Error('Quantity must be greater than zero.');
  const components = payload.components || [];
  if (!components.some((c) => c.material)) throw new Error('Add at least one component with a quantity.');
  const seen = new Set();
  components.forEach((c, i) => {
    if (!c.material) throw new Error(`Choose the material on component line ${i + 1}, or remove the line.`);
    if (!MATERIALS.some((m) => m.name === c.material)) throw new Error(`Choose the material on component line ${i + 1} from the list.`);
    if (!(checkNumber(c.qty, `The quantity of ${c.material}`, materialInfo(c.material).unit === 'MT' ? MAX.orderMt : MAX.orderQty) > 0)) throw new Error(`Enter a quantity above 0 for ${c.material}, or remove the line.`);
    const key = c.material.toLowerCase();
    if (seen.has(key)) throw new Error(`${c.material} is listed twice. Combine it into one component line.`);
    seen.add(key);
    if (!(Number(c.scrapPct || 0) >= 0 && Number(c.scrapPct || 0) <= 50)) throw new Error('Scrap percentage must be between 0 and 50.');
  });
  return components;
}

export function saveBom(payload) {
  return transaction(() => {
    const components = validateBom(payload);
    if (payload.id) {
      const existing = row('SELECT id FROM boms WHERE id = ?', [Number(payload.id)]);
      if (!existing) throw new Error('This bill of materials no longer exists.');
      run('UPDATE boms SET name=?, product_id=?, output_qty=?, description=? WHERE id=?',
        [fieldText(payload.name), Number(payload.productId), Number(payload.outputQty), payload.description || '', Number(payload.id)]);
      run('DELETE FROM bom_components WHERE bom_id = ?', [Number(payload.id)]);
      insertBomComponents(Number(payload.id), components);
      return { bomId: Number(payload.id) };
    }
    const bomNo = nextBomNo();
    return { bomId: insertBom({ ...payload, name: fieldText(payload.name), bomNo, components }), bomNo };
  });
}

export function deleteBom(id) {
  return transaction(() => {
    if (!row("SELECT 1 AS x FROM boms WHERE id = ? AND status = 'Active'", [Number(id)])) throw new Error('This bill of materials no longer exists.');
    run("UPDATE boms SET status = 'Archived' WHERE id = ?", [Number(id)]);
    return { ok: true };
  });
}

export function planRequirements(planLines) {
  const totals = {};
  (planLines || []).forEach((line) => {
    const qty = checkNumber(line.qty, 'The planned output', MAX.orderMt);
    if (!qty) return;
    const bom = row('SELECT * FROM boms WHERE id = ?', [Number(line.bomId)]);
    if (!bom) return;
    const factor = qty / bom.output_qty;
    rows('SELECT * FROM bom_components WHERE bom_id = ?', [bom.id]).forEach((c) => {
      const key = c.material;
      totals[key] = totals[key] || { material: c.material, unit: c.unit, required: 0 };
      totals[key].required += c.qty * factor * (1 + c.scrap_pct / 100);
    });
  });
  return MATERIALS.filter((m) => totals[m.name]).map((m) => {
    const t = totals[m.name];
    const required = round2(t.required);
    if (!m.purchasable) {
      return { ...t, required, purchasable: false, available: null, onOrder: 0, underQc: 0, shortfall: 0, rate: m.defaultRate, estCost: 0, supplierId: null };
    }
    const available = round2(availableStock(m.name));
    const onOrder = round2(onOrderQty(m.name));
    const underQc = round2(underQcSpotQty(m.name));
    const shortfall = round2(Math.max(0, required - available - onOrder - underQc));
    const rate = latestPurchaseRate(m.name);
    const last = row("SELECT supplier_id FROM goods_receipts WHERE material = ? AND status = 'Confirmed' AND qc_result = 'Accepted' ORDER BY created_at DESC, id DESC LIMIT 1", [m.name]);
    return { ...t, required, purchasable: true, available, onOrder, underQc, shortfall, rate, estCost: round2(shortfall * rate), supplierId: m.supplierId ?? last?.supplier_id ?? null };
  });
}
