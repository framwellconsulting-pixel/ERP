// The uploaded files on Cloudflare (QC reports): in the private R2 bucket named in cloudflare.config.ts.
// Same functions as backend/storage/files.js, but here they have to be waited for.
import { checkFile, sendBytes } from '../../backend/storage/fileTypes.js';
import { logError } from './log.js';

export { MAX_FILE_MB } from '../../backend/storage/fileTypes.js';

let bucket = null;
export function openFiles(r2Bucket) { bucket = r2Bucket; }

export async function saveFile(name, bytes) {
  const saved = checkFile(name, bytes);
  try {
    await bucket.put(saved.fileKey, bytes, { httpMetadata: { contentType: saved.fileType } });
  } catch (err) {
    logError('Storing a file in R2', err);
    throw new Error('The file could not be stored, so nothing was saved. Try again.');
  }
  return saved;
}

export async function deleteFile(key) {
  // A file that stays behind belongs to nothing and shows nowhere, so this never fails the request.
  if (key) await bucket.delete(key).catch((err) => logError(`Deleting ${key} from R2`, err));
}

export async function sendFile(res, key, name) {
  const file = await bucket.get(key);
  if (!file) return false;
  sendBytes(res, key, name, Buffer.from(await file.arrayBuffer()));
  return true;
}

export async function deleteAllFiles() {
  for (;;) {
    const { objects } = await bucket.list();
    if (!objects.length) return;
    await bucket.delete(objects.map((o) => o.key));
  }
}
