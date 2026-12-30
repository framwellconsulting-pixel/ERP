// Faults go to the screen of the server and into a file, so they can still be read after a restart.
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 5 * 1048576; // then the file starts again; the one before is kept
let file = null;

export function openLog(dir) {
  fs.mkdirSync(dir, { recursive: true });
  file = path.join(dir, 'errors.log');
}

/** what: where it happened. Never put what someone typed in here. */
export function logError(what, err) {
  console.error(what, err);
  if (!file) return;
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file.replace(/\.log$/, '.old.log'));
    fs.appendFileSync(file, `${new Date().toISOString()} ${what}\n${err?.stack || err}\n\n`);
  } catch (fault) {
    console.error('The error log cannot be written', fault); // a full disk must not stop the server
  }
}
