// Faults on Cloudflare: in the dashboard under Workers & Pages > plant-erp > Logs. Cloudflare keeps them for a few days.
/** what: where it happened. Never put what someone typed in here. */
export function logError(what, err) {
  console.error(what, err?.stack || err);
}
