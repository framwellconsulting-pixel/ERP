// Adds the names people choose from (tanks, products, materials, suppliers, customers, billed items) to a running ERP,
// through the same checks as the screens. Names it already has are skipped. It never adds a receipt, batch or sale.
//   ERP_PASSWORD=... node backend/scripts/load-names.js private/plant-names.json http://localhost:3000 manager@example.com
// Keep the file in private/, which never goes to GitHub.
import fs from 'node:fs';

const [file, site, email] = process.argv.slice(2);
if (!email || !process.env.ERP_PASSWORD) {
  console.error('Use: ERP_PASSWORD=... node backend/scripts/load-names.js <file> <address of the ERP> <email of a Manager>');
  process.exit(1);
}
let cookie = '';
async function ask(path, body) {
  const res = await fetch(`${site.replace(/\/$/, '')}/api${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: cookie }, ...(body && { body: JSON.stringify(body) })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
  return data;
}

try {
  const names = JSON.parse(fs.readFileSync(file, 'utf8'));
  await ask('/login', { email, password: process.env.ERP_PASSWORD });
  const [setup, sales] = [await ask('/plant-setup'), await ask('/sales')];
  const existing = { ...setup, customers: sales.customers, items: sales.charges };
  for (const list of ['tanks', 'products', 'materials', 'suppliers', 'customers', 'items']) {
    const has = new Set(existing[list].map((x) => x.name.toLowerCase()));
    const missing = (names[list] || []).filter((x) => !has.has(x.name.toLowerCase()));
    for (const entry of missing) {
      try { await ask(`/${list}`, entry); } catch (err) { throw new Error(`${list}, ${entry.name}: ${err.message}`); }
    }
    console.log(`${list}: ${missing.length} added, ${(names[list] || []).length - missing.length} already there`);
  }
} catch (err) {
  console.error(`Stopped. ${err.message}`);
  process.exitCode = 1;
}
