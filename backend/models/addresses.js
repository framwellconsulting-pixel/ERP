// Bill to and ship to. A document keeps its own copy of both, so a customer edited later does not change it.
// Each is saved as one JSON text: { name, address, city, state, gstin }.
import { exec } from '../storage/db.js';
import { GST_STATE_CODES } from './common.js';

const LIMITS = { name: 120, address: 300, city: 60, state: 40, gstin: 15 };

/** What was typed in a field, without the spaces around it. Anything but text or a number is refused. */
export function fieldText(value, what) {
  if (value !== undefined && value !== null && !['string', 'number'].includes(typeof value)) throw new Error(`${what} must be plain text.`);
  return String(value ?? '').trim();
}

/** The block as it is saved, or an error that says what is wrong. label: "Bill to" or "Ship to". */
export function checkAddress(block, label) {
  const clean = Object.fromEntries(Object.keys(LIMITS).map((field) => [field, fieldText(block?.[field], `${label}: the ${field}`)]));
  clean.gstin = clean.gstin.toUpperCase();
  if (!clean.name) throw new Error(`${label}: enter the name.`);
  Object.entries(LIMITS).forEach(([field, max]) => {
    if (field !== 'gstin' && clean[field].length > max) throw new Error(`${label}: the ${field} can have at most ${max} characters.`);
  });
  if (!Object.hasOwn(GST_STATE_CODES, clean.state)) throw new Error(`${label}: select the state (needed for GST).`);
  if (clean.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(clean.gstin)) throw new Error(`${label}: GSTIN must be 15 characters, starting with the 2-digit state code.`);
  const code = GST_STATE_CODES[clean.state];
  if (clean.gstin && clean.gstin.slice(0, 2) !== code) throw new Error(`${label}: GSTIN ${clean.gstin} does not belong to ${clean.state} (it should start with ${code}).`);
  return clean;
}

/** A saved challan or invoice with both blocks as objects. */
export const withAddresses = (doc) => ({ ...doc, bill_to: JSON.parse(doc.bill_to || '{}'), ship_to: JSON.parse(doc.ship_to || '{}') });

/** The blocks a new document of this customer starts with. A customer without a ship-to of their own gets the goods at the billing address. */
export function customerAddresses(c) {
  const billTo = { name: c.name, address: c.address || '', city: c.city || '', state: c.state, gstin: c.gstin || '' };
  return { bill_to: billTo, ship_to: c.ship_to ? JSON.parse(c.ship_to) : billTo };
}

/** What a form sent. No ship-to means the same as bill to. */
export function sentAddresses({ billTo, shipTo }) {
  const bill = checkAddress(billTo, 'Bill to');
  return { bill_to: bill, ship_to: shipTo ? checkAddress(shipTo, 'Ship to') : bill };
}

// Documents from before the addresses were kept get their customer's details, once: only where nothing was ever saved.
export function fillOldAddresses() {
  for (const table of ['delivery_challans', 'invoices']) {
    for (const column of ['bill_to', 'ship_to']) {
      exec(`UPDATE ${table} SET ${column} = (
        SELECT json_object('name', c.name, 'address', COALESCE(c.address, ''), 'city', COALESCE(c.city, ''), 'state', c.state, 'gstin', COALESCE(c.gstin, ''))
          FROM customers c WHERE c.id = ${table}.customer_id) WHERE ${column} IS NULL`);
    }
  }
}
