// Customers.
import { row, run, transaction } from '../storage/db.js';

// The first two digits of a GSTIN are the state code.
const GST_STATE_CODES = {
  Maharashtra: '27', Gujarat: '24', 'Madhya Pradesh': '23', Karnataka: '29', Goa: '30', Telangana: '36',
  Rajasthan: '08', Chhattisgarh: '22', 'Andhra Pradesh': '37', Delhi: '07'
};

export function saveCustomer(payload) {
  return transaction(() => {
    if (!String(payload.name || '').trim()) throw new Error('Customer name is required.');
    if (!payload.state) throw new Error('Select the customer state (needed for GST).');
    const gstin = String(payload.gstin || '').trim().toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) throw new Error('GSTIN must be 15 characters, starting with the 2-digit state code.');
    const code = GST_STATE_CODES[payload.state];
    if (gstin && code && gstin.slice(0, 2) !== code) throw new Error(`GSTIN ${gstin} does not belong to ${payload.state} (it should start with ${code}). The state decides which GST applies.`);
    const same = row('SELECT name FROM customers WHERE (? != \'\' AND gstin = ?) OR (LOWER(name) = LOWER(?) AND state = ?)',
      [gstin, gstin, payload.name.trim(), payload.state]);
    if (same) throw new Error(`${same.name} is already in the customer list.`);
    const terms = payload.termsDays === '' || payload.termsDays == null ? 30 : Number(payload.termsDays); // 0 = due on receipt
    run('INSERT INTO customers (name, gstin, state, city, terms_days, phone) VALUES (?,?,?,?,?,?)',
      [payload.name.trim(), gstin, payload.state, payload.city || '', terms >= 0 ? terms : 30, payload.phone || '']);
    return { customerId: row('SELECT last_insert_rowid() AS id').id };
  });
}
