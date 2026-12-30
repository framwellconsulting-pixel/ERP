// Keeps what is typed in a long form on this device until it is saved, so a refresh, a closed tab or an empty battery
// does not lose it. It is offered back to the same user only, and removed when they log out.
import { useEffect, useRef, useState } from 'react';
import { useSession } from './session.js';
import { readStore, writeStore } from './store.js';

const PREFIX = 'erp-kept ';
const KEEP_MS = 3 * 86400000;

/**
 * name: which form, value: what is in it, restore: puts a kept value back.
 * const kept = useKept('receipt new', form, setForm);  show <KeptEntry kept={kept} />, and call kept.clear() once it is saved or cancelled.
 */
export function useKept(name, value, restore) {
  const { user } = useSession();
  const key = `${PREFIX}${user.email} ${name}`;
  const now = JSON.stringify(value);
  const [start] = useState(now);
  const finished = useRef(false);
  const [offer, setOffer] = useState(() => {
    const kept = readStore(key);
    return kept && Date.now() - kept.at < KEEP_MS && JSON.stringify(kept.value) !== start ? kept : null;
  });
  const last = useRef(start);
  useEffect(() => {
    if (finished.current || last.current === now) return;
    last.current = now;
    writeStore(key, { at: Date.now(), value: JSON.parse(now) });
  }, [key, now]);
  const clear = () => { finished.current = true; writeStore(key, null); };
  return {
    offer,
    accept: () => { restore(offer.value); setOffer(null); },
    refuse: () => { if (now === start) writeStore(key, null); setOffer(null); },
    clear
  };
}

export function KeptEntry({ kept: { offer, accept, refuse } }) {
  if (!offer) return null;
  const when = new Date(offer.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
  return (
    <div className="kept-entry" role="status">
      <span>You did not finish an entry here on {when}. Stock and rates may have changed since.</span>
      <button type="button" className="btn btn-outline btn-sm" data-kept="continue" onClick={accept}>Continue it</button>
      <button type="button" className="btn btn-ghost btn-sm" data-kept="discard" onClick={refuse}>Discard</button>
    </div>
  );
}

export function forgetKept() {
  try { Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch (_) { /* nothing was kept */ }
}
