// Logins: accounts, passwords and sessions, and which role may do what.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { exec, row, run } from './db.js';

const scrypt = promisify(crypto.scrypt);
const SESSION_HOURS = 12; // one long shift
const COOKIE = 'erp_session';
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60000;

export const ROLES = ['Manager', 'Operator', 'QC'];

const DEMO_PASSWORD = 'petro123';
const DEMO_USERS = [
  ['V. Deshmukh', 'manager@petrochem.in', 'Manager'],
  ['R. Sharma', 'operator@petrochem.in', 'Operator'],
  ['S. Kulkarni', 'qc@petrochem.in', 'QC']
];

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}

async function passwordMatches(password, saved) {
  const [salt, hash] = saved.split(':');
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

// Only a fingerprint of the session is stored, so a copy of the database cannot be used to sign in.
const fingerprint = (token) => crypto.createHash('sha256').update(token).digest('hex');

const cleanEmail = (email) => String(email || '').trim().toLowerCase();

export async function saveUser({ name, email, role, password, isDemo = false }) {
  if (!ROLES.includes(role)) throw new Error(`The role must be one of: ${ROLES.join(', ')}.`);
  if (!String(name || '').trim()) throw new Error('Enter the name.');
  if (!/^\S+@\S+$/.test(cleanEmail(email))) throw new Error('Enter a valid email address.');
  if (String(password || '').length < 8) throw new Error('The password needs at least 8 characters.');
  run(`INSERT INTO users (name, email, role, password, is_demo) VALUES (?,?,?,?,?)
       ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role, password = excluded.password, is_demo = excluded.is_demo`,
  [name.trim(), cleanEmail(email), role, await hashPassword(password), isDemo]);
  // A new password or role signs the person out everywhere.
  run('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)', [cleanEmail(email)]);
}

// The demo accounts exist only while the demo is on: their password is public.
export async function prepareUsers({ demo }) {
  exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      password TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  if (!demo) {
    exec('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_demo = 1); DELETE FROM users WHERE is_demo = 1;');
    return;
  }
  for (const [name, email, role] of DEMO_USERS) {
    if (!row('SELECT 1 AS x FROM users WHERE email = ?', [email])) await saveUser({ name, email, role, password: DEMO_PASSWORD, isDemo: true });
  }
}

const failures = new Map(); // address + email → times of recent failed sign-ins

function recentFailures(key) {
  const list = (failures.get(key) || []).filter((t) => t > Date.now() - FAILURE_WINDOW_MS);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });

export async function login(req, res) {
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password || '');
  const key = `${req.ip} ${email}`;
  if (recentFailures(key).length >= MAX_FAILURES) {
    res.status(429).json({ error: 'Too many failed sign-ins. Wait 15 minutes, then try again.' });
    return;
  }
  const user = row('SELECT * FROM users WHERE email = ?', [email]);
  // Check a password even for an unknown email, so the reply time does not give away who has an account.
  const ok = await passwordMatches(password, user ? user.password : `${'00'.repeat(16)}:${'00'.repeat(64)}`);
  if (!user || !ok) {
    failures.set(key, [...recentFailures(key), Date.now()]);
    res.status(401).json({ error: 'Wrong email or password.' });
    return;
  }
  failures.delete(key);
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_HOURS * 3600000;
  run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)', [fingerprint(token), user.id, expires]);
  res.cookie(COOKIE, token, { ...cookieOptions(req), expires: new Date(expires) });
  res.json({ user: publicUser(user) });
}

const publicUser = ({ name, email, role }) => ({ name, email, role });

function tokenOf(req) {
  const found = String(req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  return found ? found.slice(COOKIE.length + 1) : null;
}

export function userOf(req) {
  const token = tokenOf(req);
  const user = token && row(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?',
    [fingerprint(token), Date.now()]
  );
  return user ? publicUser(user) : null;
}

export function logout(req, res) {
  const token = tokenOf(req);
  if (token) run('DELETE FROM sessions WHERE token = ?', [fingerprint(token)]);
  res.clearCookie(COOKIE, cookieOptions(req));
  res.json({ ok: true });
}
