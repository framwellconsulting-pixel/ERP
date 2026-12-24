// The only file that stores uploads (QC reports now, supplier bills later). They go into a normal folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_FILE_MB = 15;

// Allowed types. `view` types open in the browser; the rest download. Web pages and SVG are not allowed,
// because they could run scripts inside the ERP.
const TYPES = {
  pdf: { mime: 'application/pdf', view: true },
  png: { mime: 'image/png', view: true },
  jpg: { mime: 'image/jpeg', view: true },
  jpeg: { mime: 'image/jpeg', view: true },
  webp: { mime: 'image/webp', view: true },
  txt: { mime: 'text/plain', view: true },
  csv: { mime: 'text/csv' },
  doc: { mime: 'application/msword' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  xls: { mime: 'application/vnd.ms-excel' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
};

let folder = null;
export function openFiles(dir) {
  fs.mkdirSync(dir, { recursive: true });
  folder = dir;
}

const extensionOf = (name) => path.extname(String(name || '')).slice(1).toLowerCase();
// The key is ours, never the user's file name, so nobody can point it at another file on the server.
const pathOf = (key) => (/^[0-9a-f-]{36}\.[a-z]+$/.test(String(key)) ? path.join(folder, key) : null);

export function saveFile(name, bytes) {
  const type = TYPES[extensionOf(name)];
  if (!type) throw new Error(`${name} cannot be used as a QC report. Attach a PDF, image, Word, Excel, CSV or text file.`);
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Error(`${name} is empty. Attach the actual QC report.`);
  if (bytes.length > MAX_FILE_MB * 1048576) throw new Error(`The QC file is ${(bytes.length / 1048576).toFixed(1)} MB. Attach a file of ${MAX_FILE_MB} MB or less.`);
  const key = `${crypto.randomUUID()}.${extensionOf(name)}`;
  fs.writeFileSync(path.join(folder, key), bytes, { flag: 'wx' });
  return { fileKey: key, fileType: type.mime, fileSize: bytes.length };
}

export function deleteFile(key) {
  const file = pathOf(key);
  if (file) fs.rmSync(file, { force: true });
}

export function sendFile(res, key, name) {
  const file = pathOf(key);
  if (!file || !fs.existsSync(file)) return false;
  const type = TYPES[extensionOf(key)];
  res.attachment(name);
  if (type.view) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
  res.type(type.mime).send(fs.readFileSync(file));
  return true;
}

export function deleteAllFiles() {
  fs.readdirSync(folder).forEach(deleteFile);
}
