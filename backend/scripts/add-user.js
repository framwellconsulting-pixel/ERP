// Adds a login, or gives an existing one a new password, name or role:
//   npm run add-user -- "S. Kulkarni" qc@example.com QC
import crypto from 'node:crypto';
import { databaseFile, demo } from '../config.js';
import { ROLES, prepareUsers, saveUser } from '../models/users.js';
import { openDatabase, row } from '../storage/db.js';

const [name, email, role] = process.argv.slice(2);
const password = crypto.randomBytes(9).toString('base64url');
try {
  if (!role) throw new Error(`Use: npm run add-user -- "Full name" email ${ROLES.join('|')}`);
  openDatabase(databaseFile);
  await prepareUsers({ demo });
  const existed = Boolean(row('SELECT 1 AS x FROM users WHERE email = ?', [email.trim().toLowerCase()]));
  await saveUser({ name, email, role, password });
  console.log(`${existed ? 'Updated' : 'Added'} ${name} (${role}). Password: ${password}`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
