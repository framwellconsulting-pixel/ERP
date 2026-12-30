// The only file that stores uploads (QC reports now, supplier bills later). They go into a normal folder.
import fs from 'node:fs';
import path from 'node:path';
import { checkFile, sendBytes } from './fileTypes.js';

export { MAX_FILE_MB } from './fileTypes.js';

let folder = null;
export function openFiles(dir) {
  fs.mkdirSync(dir, { recursive: true });
  folder = dir;
}

// The key is ours, never the user's file name, so nobody can point it at another file on the server.
const pathOf = (key) => (/^[0-9a-f-]{36}\.[a-z]+$/.test(String(key)) ? path.join(folder, key) : null);

export function saveFile(name, bytes) {
  const saved = checkFile(name, bytes);
  fs.writeFileSync(path.join(folder, saved.fileKey), bytes, { flag: 'wx' });
  return saved;
}

export function deleteFile(key) {
  const file = pathOf(key);
  if (file) fs.rmSync(file, { force: true });
}

export function sendFile(res, key, name) {
  const file = pathOf(key);
  if (!file || !fs.existsSync(file)) return false;
  sendBytes(res, key, name, fs.readFileSync(file));
  return true;
}

export function deleteAllFiles() {
  fs.readdirSync(folder).forEach(deleteFile);
}
