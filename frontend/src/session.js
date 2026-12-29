import { createContext, useContext } from 'react';
import { COST_ROLES, MANAGERS, PURCHASE_ROLES } from '../../shared/plant.js';

export const SessionContext = createContext(null);
/** user, memory (what the screens remember until someone else signs in) and refreshCounts (the QC number in the menu). */
export const useSession = () => useContext(SessionContext);

// Pages each role may open; null = every page. A role that is not listed gets nothing.
// The server checks every request as well: this only decides what the menu shows.
const ROLE_PAGES = {
  Manager: null,
  Owner: null,
  Accountant: ['overview', 'purchases', 'sales'],
  Operator: ['overview', 'production', 'purchases'],
  QC: ['qc'],
  Gatekeeper: ['purchases'] // only the goods receipt, see Purchases.jsx
};
export function canOpen(user, page) {
  if (!Object.keys(ROLE_PAGES).includes(user?.role)) return false;
  return !ROLE_PAGES[user.role] || ROLE_PAGES[user.role].includes(page);
}
export const homePage = (user) => `/${ROLE_PAGES[user.role]?.[0] || 'overview'}`;
/** The Manager and the Owner: same rights everywhere. */
export const isManager = (user) => MANAGERS.includes(user.role);
/** Rates and amounts on the Purchases pages: everyone there except the gate. */
export const seesPurchasePrices = (user) => PURCHASE_ROLES.includes(user.role);
/** Costs on the overview, batch details and QC pages, sales figures, and correcting the cost of a receipt. */
export const seesCosts = (user) => COST_ROLES.includes(user.role);
