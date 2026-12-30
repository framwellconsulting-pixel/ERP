// Settings, taken from the environment:
//   PORT          the port to listen on (3000)
//   HOST          the address to listen on (127.0.0.1: only this machine, behind a web server with HTTPS)
//   ERP_DATA_DIR  where the database and uploaded files are kept (backend/data/)
//   ERP_BACKUP_DIR  where the backups go (backups/ in the data folder); better on another disk
//   ERP_DEMO      1 = demo plant and demo logins; leave it out for real data
// "npm run dev" adds --dev: the demo plant, without the built screens (Vite serves those while you edit).
import path from 'node:path';

const here = import.meta.dirname;

export const dev = process.argv.includes('--dev');
export const demo = dev || process.env.ERP_DEMO === '1';
export const port = Number(process.env.PORT ?? 3000);
export const host = process.env.HOST || '127.0.0.1';
export const screens = path.join(here, '../frontend/dist');

// The demo and real data never share a folder.
const dataDir = path.resolve(here, process.env.ERP_DATA_DIR || (demo ? 'data/demo' : 'data/plant'));
export const databaseFile = path.join(dataDir, 'erp.db');
export const filesDir = path.join(dataDir, 'files');
export const logDir = path.join(dataDir, 'logs');
export const backupDir = path.resolve(here, process.env.ERP_BACKUP_DIR || path.join(dataDir, 'backups'));
