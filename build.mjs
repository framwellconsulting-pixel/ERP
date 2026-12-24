// Rebuilds the dist folder for Netlify by copying the static site files.
import { rmSync, mkdirSync, cpSync } from 'node:fs';

const OUT = 'dist';
const FILES = ['index.html', 'css', 'js'];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const f of FILES) cpSync(f, `${OUT}/${f}`, { recursive: true });

console.log(`Built ${OUT}/ from: ${FILES.join(', ')}`);
