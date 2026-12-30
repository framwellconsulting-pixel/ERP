// Everything that is sent to the server goes through send(). It notices a slow or lost connection, tells
// ConnectionBar and the pages about it, and makes sure that trying a save again never saves it twice.
import { useSyncExternalStore } from 'react';
import { readStore, writeStore } from './store.js';

const READ_MS = 20000;
const SAVE_MS = 30000;
const FILE_MS = 180000; // a QC report on a phone connection
const SLOW_MS = 4000;
const CHECK_MS = 3000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ---------- What the bar at the top shows ----------

let state = 'ok'; // 'ok' | 'slow' (a save takes long) | 'down'
const watchers = new Set();
const backAgain = new Set();
const subscribe = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
export const useConnection = () => useSyncExternalStore(subscribe, () => state);
function show(next) {
  if (state === next) return;
  state = next;
  watchers.forEach((fn) => fn());
}

/** Calls fn when the connection, or an ended sign-in, is back. Returns the function that stops it. */
export const whenBack = (fn) => { backAgain.add(fn); return () => backAgain.delete(fn); };
export const tellBack = () => backAgain.forEach((fn) => fn());

let checking = false;
async function down() {
  show('down');
  if (checking) return;
  checking = true;
  while (state === 'down') {
    await wait(CHECK_MS);
    const ok = await fetch('/api/health', { signal: AbortSignal.timeout(CHECK_MS * 2) }).then((r) => r.json()).then((r) => r.ok, () => false);
    if (ok) up();
  }
  checking = false;
}
function up() {
  if (state !== 'down') return;
  show('ok');
  tellBack();
}
window.addEventListener('offline', down);

// ---------- Saving once ----------

// Every save carries an id. When no answer comes, nobody knows whether it was saved, so the id is kept for the next try
// at the same address: the server then answers what it answered before (backend/models/savedRequests.js).
const STORE = 'erp-unanswered';
const KEEP_MS = 86400000;
const running = new Set(); // ids this page is waiting for
let user = '';
export const setSender = (email) => { user = email || ''; };

function idFor(address) {
  const place = `${user} ${address}`;
  const all = readStore(STORE) || {};
  Object.keys(all).forEach((k) => { if (Date.now() - all[k].at > KEEP_MS) delete all[k]; });
  const open = all[place];
  // An id of another tab may still be on its way there; after a few minutes it is not.
  const id = open && !running.has(open.id) && (open.tab === tab() || Date.now() - open.at > FILE_MS) ? open.id : newId();
  all[place] = { id, tab: tab(), at: Date.now() };
  writeStore(STORE, all);
  return { id, place };
}
function answered({ id, place }) {
  const all = readStore(STORE) || {};
  if (all[place]?.id !== id) return;
  delete all[place];
  writeStore(STORE, all);
}
// Not crypto.randomUUID(): browsers only have it with HTTPS, and a plant network may be without.
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
let tabId = null;
function tab() { // the same after loading the page again
  tabId ||= readStore('erp-tab', sessionStorage) || newId();
  writeStore('erp-tab', tabId, sessionStorage);
  return tabId;
}

// ---------- Sending ----------

const NOT_REACHED = 'The server cannot be reached. Check the connection, then try again.';
const UNKNOWN = 'The connection broke, so it is not certain that this was saved. Your entry is still here. Once the connection is back, press the same button again: it will not be saved twice.';
class NoAnswer extends Error {}

async function ask(method, path, body, ms, headers) {
  let res;
  let data;
  try {
    res = await fetch(`/api${path}`, { method, headers, body, signal: AbortSignal.timeout(ms) });
    data = await res.json().catch((err) => { if (res.status >= 400 && res.status < 500) return {}; throw err; });
  } catch (_) {
    throw new NoAnswer(NOT_REACHED);
  }
  if (res.status >= 500 && !data.error) throw new NoAnswer(NOT_REACHED); // from the web server in front: the ERP is restarting
  return { res, data };
}

/** Returns { res, data }, or throws when there is no answer. once: a save, see above. */
export async function send(method, path, body, { once = false } = {}) {
  const isForm = body instanceof FormData;
  const headers = body && !isForm ? { 'Content-Type': 'application/json' } : {};
  const content = body && !isForm ? JSON.stringify(body) : body;
  const ms = isForm ? FILE_MS : once ? SAVE_MS : READ_MS;
  const save = once ? idFor(path) : null;
  if (save) {
    headers['X-Save-Id'] = save.id;
    running.add(save.id);
  }
  const slow = save && setTimeout(() => { if (state === 'ok') show('slow'); }, SLOW_MS);
  try {
    const start = Date.now();
    // A short break is tried again at once. That is safe for a save too, because of its id. Sign-in is left to the user.
    const again = async (err) => {
      if (Date.now() - start > 5000 || !(save || method === 'GET')) throw err;
      await wait(1000);
      return ask(method, path, content, ms, headers);
    };
    const answer = await ask(method, path, content, ms, headers).catch(again);
    if (save) answered(save);
    up();
    return answer;
  } catch (err) {
    if (!(err instanceof NoAnswer)) throw err;
    down();
    throw save ? new Error(UNKNOWN) : err;
  } finally {
    clearTimeout(slow);
    if (save) running.delete(save.id);
    if (state === 'slow' && !running.size) show('ok');
  }
}
