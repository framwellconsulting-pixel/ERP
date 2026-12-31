import { signIn, signOut, userOf } from '../middleware/session.js';
import { materialNames } from '../models/materials.js';
import { checkSignIn, cleanEmail, publicUser } from '../models/users.js';

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60000;
const failures = new Map(); // address + email → times of recent failed sign-ins

function recentFailures(key) {
  const list = (failures.get(key) || []).filter((t) => t > Date.now() - FAILURE_WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

export function me(req, res) {
  const user = userOf(req);
  res.json({ user, demo: req.app.locals.demo, ...(user && { materials: materialNames() }) });
}

export async function login(req, res) {
  const key = `${req.ip} ${cleanEmail(req.body?.email)}`;
  if (recentFailures(key).length >= MAX_FAILURES) {
    res.status(429).json({ error: 'Too many failed sign-ins. Wait 15 minutes, then try again.' });
    return;
  }
  const user = await checkSignIn(req.body?.email, req.body?.password);
  if (!user) {
    failures.set(key, [...recentFailures(key), Date.now()]);
    res.status(401).json({ error: 'Wrong email or password.' });
    return;
  }
  failures.delete(key);
  signIn(req, res, user);
  res.json({ user: publicUser(user) });
}

export function logout(req, res) {
  signOut(req, res);
  res.json({ ok: true });
}
