// The sign-in cookie: who is asking.
import { SESSION_HOURS, endSession, sessionUser, startSession } from '../models/sessions.js';

const COOKIE = 'erp_session';
const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });

function tokenOf(req) {
  const found = String(req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  return found ? found.slice(COOKIE.length + 1) : null;
}

export const userOf = (req) => sessionUser(tokenOf(req));

export function signIn(req, res, user) {
  const expires = new Date(Date.now() + SESSION_HOURS * 3600000);
  res.cookie(COOKIE, startSession(user.id, expires.getTime()), { ...cookieOptions(req), expires });
}

export function signOut(req, res) {
  endSession(tokenOf(req));
  res.clearCookie(COOKIE, cookieOptions(req));
}
