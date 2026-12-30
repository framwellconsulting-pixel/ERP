import crypto from 'node:crypto';
import * as qc from '../models/qc.js';
import { beingCorrected } from '../models/corrections.js';
import { deleteFile, saveFile, sendFile } from '../storage/files.js';
import { forRole } from '../views/forRole.js';

export const list = (req, res) => res.json(forRole(req.user, { ...qc.getQcRequests(), counts: qc.qcPendingCounts(), correcting: beingCorrected() }));
export const counts = (req, res) => res.json(qc.qcPendingCounts());

export async function report(req, res) {
  const file = qc.getQcFile(req.params.id);
  if (!file?.file_key || !await sendFile(res, file.file_key, file.file_name)) res.status(404).json({ error: 'No copy of this file is stored.' });
}

const notAForm = () => Object.assign(new Error('Not a form'), { status: 400 });

// The report file and the remarks arrive together, as a normal web form. fileHash stands for the file when two tries are compared.
export async function readDecision(req, res, next) {
  if (!Buffer.isBuffer(req.body)) throw notAForm();
  const form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData().catch(() => { throw notAForm(); });
  const attached = form.get('file');
  const fileName = attached instanceof File ? attached.name.trim() : '';
  req.fileBytes = fileName ? Buffer.from(await attached.arrayBuffer()) : null;
  req.body = {
    decision: form.get('decision'), remarks: form.get('remarks'), fileName, fileHash: req.fileBytes && crypto.createHash('sha256').update(req.fileBytes).digest('hex')
  };
  next();
}

// The report is stored first, because the save itself cannot wait for anything. next() runs the whole decision.
// If it was refused, or an earlier try had saved it already, this file goes again.
export async function storeReport(req, res, next) {
  const { fileName } = req.body;
  req.file = fileName ? await saveFile(fileName, req.fileBytes) : {};
  next();
  if (!req.fileUsed || res.statusCode !== 200) await deleteFile(req.file.fileKey);
}

export function decide(req, res) {
  const { decision, remarks, fileName } = req.body;
  res.json(qc.decideQc({ ...req.file, fileName, requestId: req.params.id, decision, remarks, decidedBy: req.user.name, role: req.user.role }));
  req.fileUsed = true;
}
