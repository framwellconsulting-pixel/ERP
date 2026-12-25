// Puts the server together: the API under /api, and the built screens for every other address.
import path from 'node:path';
import express from 'express';
import { notFound, reportError } from './middleware/errors.js';
import routes from './routes/index.js';

export function createApp({ demo = false, screens = null } = {}) {
  const app = express();
  app.locals.demo = demo;
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback'); // the web server in front, on the same machine, handles HTTPS
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, routes, notFound, reportError);
  if (screens) serveScreens(app, screens);
  return app;
}

function serveScreens(app, dir) {
  // Files in assets/ have a new name after every change, so browsers may keep them.
  app.use(express.static(dir, { index: false, setHeaders: (res, file) => { if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  // Every other address is a page of the app.
  app.get('/{*page}', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(dir, 'index.html')));
}
