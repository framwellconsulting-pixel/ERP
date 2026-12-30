import path from 'node:path';
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = import.meta.dirname;
const normal = path.join(here, '../backend/storage');
const SWAPPED = ['db.js', 'files.js', 'log.js', 'backups.js'];

// Wherever the server asks for one of these files, it gets the Cloudflare version with the same functions.
const cloudflareStorage = {
  name: 'cloudflare-storage',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer || !source.startsWith('.')) return null;
    const file = path.resolve(path.dirname(importer.split('?')[0]), source);
    const name = path.basename(file);
    return path.dirname(file) === path.resolve(normal) && SWAPPED.includes(name) ? path.join(here, 'storage', name).replaceAll('\\', '/') : null;
  }
};

export default defineConfig({
  root: here,
  plugins: [cloudflareStorage, react(), cloudflare()],
  server: { fs: { allow: [path.resolve(here, '..')] } }
});
