// The server's half of the view: what each role gets to see of an answer. React draws the rest.
import { COST_ROLES } from '../../shared/plant.js';

// Prices are removed here, so they never reach a browser that may not show them.
const COST_FIELDS = new Set(['rate', 'cost', 'landed_rate', 'landed_cost_per_unit', 'total_raw_cost', 'cost_per_mt', 'freight', 'non_claimable_tax',
  'amount']);

const seesCosts = (user) => COST_ROLES.includes(user.role);

function withoutCosts(value) {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !COST_FIELDS.has(key)).map(([key, v]) => [key, withoutCosts(v)]));
}

export const forRole = (user, data) => (seesCosts(user) ? data : withoutCosts(data));

// Everyone who receives goods enters the cost, the gate too. Only those who may correct the cost of a confirmed receipt get the list for it.
export function receiptFormFor(user, { costReceipts, ...form }) {
  return seesCosts(user) ? { ...form, costReceipts } : form;
}

// Sales figures are only for those who see costs.
export function overviewFor(user, { sales, ...plant }) {
  return seesCosts(user) ? { ...plant, sales } : withoutCosts(plant);
}
