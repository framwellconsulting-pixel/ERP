// Adds a login, or gives an existing one a new password, name or role:
//   npm run add-user -- "S. Kulkarni" qc@example.com QC
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareUsers, saveUser } from './auth.js';
import { openDatabase, row } from './db.js';

const [name, email, role] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const password = crypto.randomBytes(9).toString('base64url');
try {
  if (!role) throw new Error('Use: npm run add-user -- "Full name" email Manager|Operator|QC');
  openDatabase(path.join(path.resolve(root, process.env.ERP_DATA_DIR || 'data/plant'), 'erp.db'));
  await prepareUsers({ demo: false });
  const existed = Boolean(row('SELECT 1 AS x FROM users WHERE email = ?', [email.trim().toLowerCase()]));
  await saveUser({ name, email, role, password });
  console.log(`${existed ? 'Updated' : 'Added'} ${name} (${role}). Password: ${password}`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
