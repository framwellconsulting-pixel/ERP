// Suppliers.
import { rows, row, run, transaction } from '../storage/db.js';
import { fieldText } from './common.js';

export const getSuppliers = () => rows('SELECT * FROM suppliers ORDER BY name');

/** code: a short name for narrow lists. */
export function saveSupplier(payload) {
  return transaction(() => {
    const name = fieldText(payload.name, 'The supplier name', 80).replace(/\s+/g, ' ');
    if (!name) throw new Error('Enter the name of the supplier.');
    const code = fieldText(payload.code, 'The short name', 12) || name.slice(0, 12).trim();
    const same = getSuppliers().find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (same) throw new Error(`${same.name} is already in the supplier list.`);
    run('INSERT INTO suppliers (name, code) VALUES (?, ?)', [name, code]);
    return { supplierId: row('SELECT last_insert_rowid() AS id').id };
  });
}
