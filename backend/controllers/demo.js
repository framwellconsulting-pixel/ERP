import { deleteAllFiles } from '../storage/files.js';
import { resetDemo } from '../storage/prepare.js';

export function reset(req, res) {
  const result = resetDemo();
  deleteAllFiles(); // QC reports belong to the QC records that were just wiped
  res.json(result);
}
