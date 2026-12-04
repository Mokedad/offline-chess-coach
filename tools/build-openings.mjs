// Builds data/openings.json from the Lichess chess-openings TSV files (CC0).
// Usage: node tools/build-openings.mjs [path/to/folder/with/a-e.tsv]
// Default source is tools/source (copies of Mokedad/chess--openings, which is forked from lichess-org/chess-openings).
// Each entry: { e: "B90", n: "Sicilian Defence: Najdorf Variation", m: ["e4","c5",...] }
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = process.argv[2] || join(here, 'source');
const outFile = join(here, '..', 'data', 'openings.json');

const seen = new Set();
const entries = [];

for (const file of readdirSync(srcDir).filter((f) => f.endsWith('.tsv')).sort()) {
  const lines = readFileSync(join(srcDir, file), 'utf8').split(/\r?\n/);
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split('\t');
    if (!eco || !name || !pgn) continue;
    const moves = pgn
      .replace(/\{[^}]*\}/g, ' ')
      .split(/\s+/)
      .filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))
      .map((t) => t.replace(/[+#!?]+$/g, ''));
    if (moves.length === 0) continue;
    const key = eco + '|' + name + '|' + moves.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ e: eco, n: name, m: moves });
  }
}

entries.sort((a, b) => (a.e === b.e ? a.n.localeCompare(b.n) : a.e.localeCompare(b.e)));
writeFileSync(outFile, JSON.stringify({ source: 'Lichess chess-openings (CC0)', count: entries.length, openings: entries }));
console.log(`Wrote ${entries.length} openings to ${outFile}`);
