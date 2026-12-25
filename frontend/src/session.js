import { createContext, useContext } from 'react';

export const SessionContext = createContext(null);
/** user, memory (what the screens remember until someone else signs in) and refreshCounts (the QC number in the menu). */
export const useSession = () => useContext(SessionContext);

// Pages each role may open; null = every page. A role that is not listed gets nothing.
// The server checks every request as well: this only decides what the menu shows.
const ROLE_PAGES = {
  Manager: null,
  QC: ['qc'],
  Operator: ['overview', 'production', 'purchases', 'diesel']
};
export function canOpen(user, page) {
  if (!Object.keys(ROLE_PAGES).includes(user?.role)) return false;
  return !ROLE_PAGES[user.role] || ROLE_PAGES[user.role].includes(page);
}
export const homePage = (user) => `/${ROLE_PAGES[user.role]?.[0] || 'overview'}`;
/** Costs on the overview, batch details and QC pages. */
export const seesCosts = (user) => user.role === 'Manager';
