// Suppliers.
import { rows, row, run, transaction } from '../storage/db.js';
import { fieldText, isInUse, refuseInUse } from './common.js';

export const getSuppliers = () => rows('SELECT * FROM suppliers ORDER BY name');

const USES = ['raw_material_lots', 'goods_receipts', 'purchase_orders'].map((table) => [table, 'supplier_id']);

export function deleteSupplier(id) {
  return transaction(() => {
    const supplier = row('SELECT * FROM suppliers WHERE id = ?', [Number(id)]);
    if (!supplier) throw new Error('Supplier not found.');
    if (isInUse(USES, supplier.id)) refuseInUse(supplier.name);
    run('DELETE FROM suppliers WHERE id = ?', [supplier.id]);
    return { ok: true };
  });
}

/** Adds a supplier, or changes the one with this id. code: a short name for narrow lists. */
export function saveSupplier(payload) {
  return transaction(() => {
    const old = payload.id ? row('SELECT * FROM suppliers WHERE id = ?', [Number(payload.id)]) : null;
    if (payload.id && !old) throw new Error('Supplier not found.');
    const name = fieldText(payload.name, 'The supplier name', 80).replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the name of the supplier.');
    const code = fieldText(payload.code, 'The short name', 12) || name.slice(0, 12).trim();
    const same = getSuppliers().find((s) => s.id !== old?.id && s.name.toLowerCase() === name.toLowerCase());
    if (same) throw new Error(`${same.name} is already in the supplier list.`);
    if (old) {
      run('UPDATE suppliers SET name = ?, code = ? WHERE id = ?', [name, code, old.id]);
      return { supplierId: old.id };
    }
    run('INSERT INTO suppliers (name, code) VALUES (?, ?)', [name, code]);
    return { supplierId: row('SELECT last_insert_rowid() AS id').id };
  });
}
