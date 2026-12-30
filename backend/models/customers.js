// Customers.
import { row, run, transaction } from '../storage/db.js';
import { checkAddress } from './addresses.js';
import { fieldText } from './common.js';

/** Adds a customer, or changes the one with this id. No ship-to means the same as the billing address. */
export function saveCustomer(payload) {
  return transaction(() => {
    const id = payload.id ?? null; // none: a new customer
    if (id !== null && !(Number.isInteger(id) && row('SELECT 1 AS x FROM customers WHERE id = ?', [id]))) throw new Error('Customer not found.');
    const { name, address, city, state, gstin } = checkAddress(payload, 'Customer');
    const shipTo = payload.shipTo ? JSON.stringify(checkAddress(payload.shipTo, 'Ship to')) : null;
    const same = row('SELECT name FROM customers WHERE ((? != \'\' AND gstin = ?) OR (LOWER(name) = LOWER(?) AND state = ?)) AND id IS NOT ?',
      [gstin, gstin, name, state, id]);
    if (same) throw new Error(`${same.name} is already in the customer list.`);
    const terms = Number(fieldText(payload.termsDays, 'Customer: the payment terms') || 30); // 0 = due on receipt
    if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw new Error('Customer: the payment terms must be a whole number of days from 0 to 365.');
    const phone = fieldText(payload.phone, 'Customer: the phone');
    if (phone.length > 30) throw new Error('Customer: the phone can have at most 30 characters.');
    if (id !== null) {
      run('UPDATE customers SET name = ?, gstin = ?, state = ?, city = ?, address = ?, ship_to = ?, terms_days = ?, phone = ? WHERE id = ?',
        [name, gstin, state, city, address, shipTo, terms, phone, id]);
      return { customerId: id };
    }
    run('INSERT INTO customers (name, gstin, state, city, address, ship_to, terms_days, phone) VALUES (?,?,?,?,?,?,?,?)',
      [name, gstin, state, city, address, shipTo, terms, phone]);
    return { customerId: row('SELECT last_insert_rowid() AS id').id };
  });
}
