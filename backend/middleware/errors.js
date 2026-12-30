// Turns what went wrong into an answer the screens can show.
import { MAX_FILE_MB } from '../storage/files.js';
import { logError } from '../storage/log.js';

export const notFound = (req, res) => res.status(404).json({ error: 'Not found.' });

export function reportError(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') return res.status(413).json({ error: `The file is too large. Attach a file of ${MAX_FILE_MB} MB or less.` });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: 'The request could not be read.' });
  // The models refuse with a plain Error written for the user. Anything else is a fault in the program.
  if (err.constructor === Error && !err.code) return res.status(400).json({ error: err.message });
  logError(`${req.method} ${req.originalUrl.split('?')[0]}`, err);
  return res.status(500).json({ error: 'Something went wrong on the server, so nothing was saved. Try again.' });
}
