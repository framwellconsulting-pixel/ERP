// The browser's storage. It can be full or switched off; the ERP then works without it.
export function readStore(key, place = localStorage) {
  try { return JSON.parse(place.getItem(key)); } catch (_) { return null; }
}
export function writeStore(key, value, place = localStorage) {
  try { if (value === null) place.removeItem(key); else place.setItem(key, JSON.stringify(value)); } catch (_) { /* not kept */ }
}
