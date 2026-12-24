// Talks to the server. Every screen reads with useApi() and saves with useAction().
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router';

export { useAction } from './action.js';

let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };

async function request(method, path, body) {
  const isForm = body instanceof FormData;
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : {},
      body: body && !isForm ? JSON.stringify(body) : body
    });
  } catch (_) {
    throw new Error('The server cannot be reached. Check the connection, then try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && path !== '/login') onSignedOut();
  throw new Error(data.error || 'The server did not answer properly. Try again.');
}

export const get = (path) => request('GET', path);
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
 * version goes up with every load: use it as the key of a form, so the form starts again with the new data.
 */
export function useApi(path, { live = false } = {}) {
  const { key } = useLocation();
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ path: null, data: null, error: null, version: 0, at: null });
  const reload = useCallback(() => setNonce((n) => n + 1), []);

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
    const refresh = () => { if (!document.hidden) reload(); };
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [live, reload]);

  const ready = state.path === path;
  return { data: ready ? state.data : null, error: ready ? state.error : null, version: state.version, at: state.at, reload };
}
