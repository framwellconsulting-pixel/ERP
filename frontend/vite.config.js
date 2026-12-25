import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    // While you edit: Vite serves the screens and passes every /api request on to the backend.
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT || 3000}` },
    fs: { allow: [path.resolve(import.meta.dirname, '..')] } // shared/ is next to frontend/
  }
});
