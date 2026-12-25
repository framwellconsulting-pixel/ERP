// Sign-ins that are still open.
import crypto from 'node:crypto';
import { row, run } from '../storage/db.js';
import { publicUser } from './users.js';

export const SESSION_HOURS = 12; // one long shift

// Only a fingerprint of the session is stored, so a copy of the database cannot be used to sign in.
const fingerprint = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function startSession(userId, expiresAt) {
  const token = crypto.randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)', [fingerprint(token), userId, expiresAt]);
  return token;
}

export function sessionUser(token) {
  const user = token && row(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?',
    [fingerprint(token), Date.now()]
  );
  return user ? publicUser(user) : null;
}

export function endSession(token) {
  if (token) run('DELETE FROM sessions WHERE token = ?', [fingerprint(token)]);
}
