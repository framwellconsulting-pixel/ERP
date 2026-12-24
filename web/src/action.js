// Messages at the bottom of the screen, and the guard around every save.
import { useRef, useState } from 'react';

let show = () => {};
let lastId = 0;
export const showToastsWith = (fn) => { show = fn; };
/** type: 'default' | 'success' | 'error' */
export function toast(message, type = 'default') {
  lastId += 1;
  show({ message, type, id: lastId });
}

/**
 * Runs a save. While it runs, busy is true and a second click does nothing.
 * once: stay busy after it worked, for forms that are about to close or start again.
 */
export function useAction({ once = false, onError = (err) => toast(err.message, 'error') } = {}) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    let worked = false;
    try {
      worked = (await action()) !== false; // false: the form found a mistake and did not save
    } catch (err) {
      onError(err);
    }
    if (worked && once) return;
    running.current = false;
    setBusy(false);
  };
  return [busy, run];
}
