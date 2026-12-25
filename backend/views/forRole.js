// The server's half of the view: what each role gets to see of an answer. React draws the rest.
// Prices are removed here, so they never reach a browser that may not show them.
const COST_FIELDS = new Set(['rate', 'cost', 'landed_rate', 'landed_cost_per_unit', 'total_raw_cost', 'cost_per_mt', 'freight', 'non_claimable_tax']);

function withoutCosts(value) {
  if (Array.isArray(value)) return value.map(withoutCosts);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !COST_FIELDS.has(key)).map(([key, v]) => [key, withoutCosts(v)]));
}

export const forRole = (user, data) => (user.role === 'Manager' ? data : withoutCosts(data));

// Only the Manager sees sales figures.
export function overviewFor(user, { sales, ...plant }) {
  return user.role === 'Manager' ? { ...plant, sales } : withoutCosts(plant);
}
