// Logins: accounts, passwords and roles.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { exec, row, run } from '../storage/db.js';
import { ROLE_NAMES } from '../../shared/plant.js';

const scrypt = promisify(crypto.scrypt);

export const ROLES = Object.keys(ROLE_NAMES);

const DEMO_PASSWORD = 'petro123';
const DEMO_USERS = [
  ['V. Deshmukh', 'manager@petrochem.in', 'Manager'],
  ['R. Sharma', 'operator@petrochem.in', 'Operator'],
  ['S. Kulkarni', 'qc@petrochem.in', 'QC'],
  ['A. Pawar', 'gatekeeper@petrochem.in', 'Gatekeeper'],
  ['N. Joshi', 'accountant@petrochem.in', 'Accountant'],
  ['P. Mehta', 'owner@petrochem.in', 'Owner']
];

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}

async function passwordMatches(password, saved) {
  const [salt, hash] = saved.split(':');
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

export const cleanEmail = (email) => String(email || '').trim().toLowerCase();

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

// The user with this email and password, or null.
export async function checkSignIn(email, password) {
  const user = row('SELECT * FROM users WHERE email = ?', [cleanEmail(email)]);
  // Check a password even for an unknown email, so the reply time does not give away who has an account.
  const ok = await passwordMatches(String(password || ''), user ? user.password : `${'00'.repeat(16)}:${'00'.repeat(64)}`);
  return user && ok ? user : null;
}

export const publicUser = ({ name, email, role }) => ({ name, email, role });
