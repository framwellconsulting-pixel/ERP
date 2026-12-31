// Gets a newly opened database ready, and rebuilds the demo.
import { row } from './db.js';
import { createSchema } from './schema.js';
import { statValue, dayNumber, ensureDieselTank, ensureLine3, rebuildDemo } from './demo.js';
import { dateOffset } from '../models/common.js';
import { fillOldAddresses } from '../models/addresses.js';
import { ensureChargeItems } from '../models/products.js';
import { loadMaterials } from '../models/materials.js';
import { ensureQcRequests } from '../models/qc.js';

const count = (table) => row(`SELECT COUNT(*) AS c FROM ${table}`).c;
const isDemo = () => statValue('seed_date') !== null;

// With demo on, an empty database is filled with the demo plant, and a demo nobody has changed is rebuilt
// for a new day. A database with real data is never rebuilt.
export function prepareDatabase({ demo }) {
  createSchema();
  const complete = count('tanks') > 0 && count('products') > 0;
  const stale = statValue('user_changes') === 0 && statValue('seed_date') !== dayNumber(dateOffset(0));
  const empty = !isDemo() && count('tanks') === 0 && count('goods_receipts') === 0 && count('customers') === 0;
  if (demo && (empty || (isDemo() && (!complete || stale)))) rebuildDemo();
  if (isDemo()) { // a demo from before the third line or the diesel tank; a real database gets no sample rows
    ensureLine3();
    ensureDieselTank();
  }
  loadMaterials();
  ensureChargeItems();
  fillOldAddresses();
  ensureQcRequests();
}

export function resetDemo() {
  if (!isDemo()) throw new Error('This database holds real plant data, so it cannot be reset.');
  rebuildDemo();
  loadMaterials();
  ensureQcRequests();
  return { ok: true };
}
