// Starts the ERP. Settings come from the environment:
//   PORT          the port to listen on (3000)
//   HOST          the address to listen on (127.0.0.1: only this machine, behind a web server with HTTPS)
//   ERP_DATA_DIR  where the database and uploaded files are kept (data/)
//   ERP_DEMO      1 = demo plant and demo logins; leave it out for real data
// "npm run dev" adds --dev: the demo plant, with the screens rebuilt as you edit them.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.js';
import { prepareUsers } from './auth.js';
import { closeDatabase, openDatabase } from './db.js';
import { openFiles } from './files.js';
import { prepareDatabase } from './rules/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');
const demo = dev || process.env.ERP_DEMO === '1';
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST || '127.0.0.1';
// The demo and real data never share a folder.
const dataDir = path.resolve(root, process.env.ERP_DATA_DIR || (demo ? 'data/demo' : 'data/plant'));

openDatabase(path.join(dataDir, 'erp.db'));
openFiles(path.join(dataDir, 'files'));
prepareDatabase({ demo });
await prepareUsers({ demo });

const app = createApp({ demo });
if (dev) {
  const { createServer } = await import('vite');
  const vite = await createServer({ configFile: path.join(root, 'web/vite.config.js'), server: { middlewareMode: true } });
  app.use(vite.middlewares);
} else {
  const web = path.join(root, 'web/dist');
  app.use(express.static(web, { index: false, setHeaders: (res, file) => { if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  // Every other address is a page of the app.
  app.get('/{*page}', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(web, 'index.html')));
}

const server = app.listen(port, host, (err) => {
  if (err) throw err;
  console.log(`Plant ERP is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}${demo ? ' with demo data' : ''}`);
});

function stop() {
  server.close(() => { closeDatabase(); process.exit(0); });
  server.closeIdleConnections();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
