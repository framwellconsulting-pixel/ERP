// Everything the API can call. The screens never see SQL; they only see these functions.
import { row } from '../db.js';
import { createSchema } from './schema.js';
import { dateOffset } from './common.js';
import { ensureQcRequests } from './qc.js';
import { statValue, dayNumber, rebuildDemo } from './demo.js';

export * from './common.js';
export * from './stock.js';
export * from './purchases.js';
export * from './production.js';
export * from './qc.js';
export * from './sales.js';
export * from './dashboards.js';

const count = (table) => row(`SELECT COUNT(*) AS c FROM ${table}`).c;
const isDemo = () => statValue('seed_date') !== null;

// Gets a newly opened database ready. With demo on, an empty database is filled with the demo plant, and a
// demo nobody has changed is rebuilt for a new day. A database with real data is never rebuilt.
export function prepareDatabase({ demo }) {
  createSchema();
  const complete = count('tanks') > 0 && count('products') > 0;
  const stale = statValue('user_changes') === 0 && statValue('seed_date') !== dayNumber(dateOffset(0));
  const empty = !isDemo() && count('tanks') === 0 && count('goods_receipts') === 0 && count('customers') === 0;
  if (demo && (empty || (isDemo() && (!complete || stale)))) rebuildDemo();
  ensureQcRequests();
}

export function resetDemo() {
  if (!isDemo()) throw new Error('This database holds real plant data, so it cannot be reset.');
  rebuildDemo();
  ensureQcRequests();
  return { ok: true };
}
