// What may be uploaded and how it is sent back. Used by files.js here and by cloudflare/storage/files.js.
import crypto from 'node:crypto';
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

const extensionOf = (name) => path.extname(String(name || '')).slice(1).toLowerCase();

/** Refuses a file that is not allowed, and gives an allowed one its key. */
export function checkFile(name, bytes) {
  const type = TYPES[extensionOf(name)];
  if (!type) throw new Error(`${name} cannot be used as a QC report. Attach a PDF, image, Word, Excel, CSV or text file.`);
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Error(`${name} is empty. Attach the actual QC report.`);
  if (bytes.length > MAX_FILE_MB * 1048576) throw new Error(`The QC file is ${(bytes.length / 1048576).toFixed(1)} MB. Attach a file of ${MAX_FILE_MB} MB or less.`);
  return { fileKey: `${crypto.randomUUID()}.${extensionOf(name)}`, fileType: type.mime, fileSize: bytes.length };
}

export function sendBytes(res, key, name, bytes) {
  const type = TYPES[extensionOf(key)];
  res.attachment(name);
  if (type.view) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
  res.type(type.mime).send(bytes);
}
