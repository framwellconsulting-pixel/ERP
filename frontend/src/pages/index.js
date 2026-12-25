import { lazy } from 'react';

// Each page is loaded when it is first opened, so signing in stays quick on a phone.
export const PAGES = {
  overview: lazy(() => import('./Overview.jsx')),
  production: lazy(() => import('./Production.jsx')),
  purchases: lazy(() => import('./Purchases.jsx')),
  qc: lazy(() => import('./Qc.jsx')),
  sales: lazy(() => import('./Sales.jsx')),
  diesel: lazy(() => import('./Diesel.jsx')),
  report: lazy(() => import('./DailyReport.jsx')),
  inventory: lazy(() => import('./Inventory.jsx')) // not in the menu for now: the overview shows live inventory
};
