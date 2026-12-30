// The uploaded files on Cloudflare (QC reports). They are kept in the database in pieces of 1 MB, because one row can
// hold 8 MB at most. So a file and the decision it belongs to are saved together, and no other storage is needed.
import { checkFile, sendBytes } from '../../backend/storage/fileTypes.js';
import { exec, rows, run } from './db.js';

export { MAX_FILE_MB } from '../../backend/storage/fileTypes.js';

const PIECE = 1048576;

export function openFiles() {
  exec('CREATE TABLE IF NOT EXISTS file_pieces (file_key TEXT NOT NULL, n INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (file_key, n))');
}

export function saveFile(name, bytes) {
  const saved = checkFile(name, bytes);
  for (let n = 0; n * PIECE < bytes.length; n += 1) {
    run('INSERT INTO file_pieces (file_key, n, bytes) VALUES (?,?,?)', [saved.fileKey, n, new Uint8Array(bytes.subarray(n * PIECE, (n + 1) * PIECE)).buffer]);
  }
  return saved;
}

export function deleteFile(key) {
  if (key) run('DELETE FROM file_pieces WHERE file_key = ?', [key]);
}

export function sendFile(res, key, name) {
  const pieces = rows('SELECT bytes FROM file_pieces WHERE file_key = ? ORDER BY n', [key]);
  if (!pieces.length) return false;
  sendBytes(res, key, name, Buffer.concat(pieces.map((p) => Buffer.from(p.bytes))));
  return true;
}

export const deleteAllFiles = () => exec('DELETE FROM file_pieces');
