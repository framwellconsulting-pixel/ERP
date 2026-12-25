// Starts the ERP. The settings are listed in config.js.
import { createApp } from './app.js';
import { databaseFile, demo, dev, filesDir, host, port, screens } from './config.js';
import { prepareUsers } from './models/users.js';
import { closeDatabase, openDatabase } from './storage/db.js';
import { openFiles } from './storage/files.js';
import { prepareDatabase } from './storage/prepare.js';

openDatabase(databaseFile);
openFiles(filesDir);
prepareDatabase({ demo });
await prepareUsers({ demo });

const server = createApp({ demo, screens: dev ? null : screens }).listen(port, host, (err) => {
  if (err) throw err;
  const address = `http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`;
  console.log(dev ? `The server is ready at ${address}/api. Open the address Vite prints.` : `Plant ERP is running at ${address}${demo ? ' with demo data' : ''}`);
});

function stop() {
  server.close(() => { closeDatabase(); process.exit(0); });
  server.closeIdleConnections();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
