// Copy the files the app ships into www/, the folder Capacitor packs into the iOS app.
// Tests, tools and source data stay out of the app bundle.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const SHIP = [
  'index.html', 'manifest.json', 'sw.js',
  'css', 'js', 'data', 'pieces', 'assets',
  'lib/chess.js', 'lib/CHESSJS-LICENSE.txt',
];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const item of SHIP) {
  const from = join(root, item);
  if (!existsSync(from)) throw new Error(`Missing ${item}`);
  cpSync(from, join(out, item), { recursive: true });
}
console.log(`Copied ${SHIP.length} items to www/`);
