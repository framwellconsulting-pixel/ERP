// Starts the ERP. The settings are listed in config.js.
import { createApp } from './app.js';
import { backupDir, databaseFile, demo, dev, filesDir, host, logDir, port, screens } from './config.js';
import { prepareUsers } from './models/users.js';
import { startBackups } from './storage/backups.js';
import { closeDatabase, openDatabase } from './storage/db.js';
import { openFiles } from './storage/files.js';
import { logError, openLog } from './storage/log.js';
import { prepareDatabase } from './storage/prepare.js';

openLog(logDir);
// After an unexpected fault the program may be half-way through something, so it stops and has to be started again.
// Every save is complete or not there at all, so nothing is damaged.
['uncaughtException', 'unhandledRejection'].forEach((event) => process.on(event, (err) => { logError('The server stopped', err); process.exit(1); }));

openDatabase(databaseFile);
openFiles(filesDir);
prepareDatabase({ demo });
await prepareUsers({ demo });
if (!demo) await startBackups({ databaseFile, filesDir, backupDir }); // the demo can be rebuilt

const server = createApp({ demo, screens: dev ? null : screens }).listen(port, host, (err) => {
  if (err) throw err;
  const address = `http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`;
  console.log(dev ? `The server is ready at ${address}/api. Open the address Vite prints.` : `Plant ERP is running at ${address}${demo ? ' with demo data' : ''}`);
});

function stop() {
  server.close(() => { closeDatabase(); process.exit(0); });
  server.closeIdleConnections();
  setTimeout(() => { closeDatabase(); process.exit(0); }, 10000).unref(); // someone on a very slow connection
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
