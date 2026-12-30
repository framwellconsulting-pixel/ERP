// Backups by hand. The settings are the same as for the server (config.js).
//   npm run backup                          makes one now; the server may be running
//   npm run restore                         lists what there is
//   npm run restore -- erp-2026-12-30.db    puts that one back; stop the server first
import { backupDir, databaseFile, filesDir } from '../config.js';
import { listBackups, makeBackup, manualName, restoreBackup } from '../storage/backups.js';

const places = { databaseFile, filesDir, backupDir };
const [what, name] = process.argv.slice(2);
try {
  if (what === 'make') console.log(`Backup made: ${await makeBackup(places, manualName())}`);
  else if (name) console.log(`${name} is back in place. What was there before is in ${restoreBackup(places, name)}`);
  else console.log(`Backups in ${backupDir}:\n${listBackups(backupDir).join('\n') || 'none'}\nPut one back with: npm run restore -- <name>`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
