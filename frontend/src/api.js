// Talks to the server. Every screen reads with useApi() and saves with useAction().
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { setMaterials } from '../../shared/plant.js';
import { send, whenBack } from './connection.js';

export { useAction } from './action.js';

let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };

// These save nothing, so they need no protection against saving twice.
const SAVES_NOTHING = ['/login', '/logout', '/demo/reset', '/boms/plan'];

async function request(method, path, body) {
  const { res, data } = await send(method, path, body, { once: method !== 'GET' && !SAVES_NOTHING.includes(path) });
  if (res.ok) return data;
  if (res.status === 401 && path !== '/login') onSignedOut();
  throw new Error(data.error || 'The server did not answer properly. Try again.');
}

// A form comes with the materials as they are now, so a name added or changed by someone else is there without signing in again.
export async function get(path) {
  const data = await request('GET', path);
  if (data.materialList) setMaterials(data.materialList);
  return data;
}
export const post = (path, body = {}) => request('POST', path, body);
export const del = (path) => request('DELETE', path);

/** An address with its query, leaving out what is empty: url('/x', { a: 1, b: null }) → '/x?a=1' */
export function url(path, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== null && v !== undefined && v !== '')).toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Loads a page's data, and loads it again on every navigation, so a page never shows old stock.
 * live: also refresh every minute and when the user comes back to the tab. Only for pages without a form.
 * at: when the data was loaded, for "updated 10:32:05".
 * refresh: loads the data again without a new version, so a form that is being filled in stays as it is.
 * version goes up with every load: use it as the key of a form, so the form starts again with the new data.
 */
export function useApi(path, { live = false } = {}) {
  const { key } = useLocation();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ path: null, data: null, error: null, version: 0, at: null });
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const refresh = useCallback(async () => {
    const data = await get(path);
    setState((s) => (s.path === path ? { ...s, data, error: null, at: new Date() } : s));
  }, [path]);

  useEffect(() => {
    let current = true;
    get(path).then(
      (data) => { if (current) setState((s) => ({ path, data, error: null, version: s.version + 1, at: new Date() })); },
      (error) => { if (current) setState((s) => ({ ...s, path, data: s.path === path ? s.data : null, error })); }
    );
    return () => { current = false; };
  }, [path, key, nonce]);

  useEffect(() => {
    if (!live) return undefined;
    const again = () => { if (!document.hidden) reload(); };
    const timer = setInterval(again, 60000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', again); };
  }, [live, reload]);

  // A load that failed is tried again once the connection is back. A form keeps what it has.
  const failed = Boolean(state.error) && (live || !state.data);
  useEffect(() => (failed ? whenBack(reload) : undefined), [failed, reload]);

  const ready = state.path === path;
  return { data: ready ? state.data : null, error: ready ? state.error : null, version: state.version, at: state.at, reload, refresh };
}
