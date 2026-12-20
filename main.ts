// main.ts — hand-in program for WIND-LAYER FERRY: 552 routes, 6 wind bands.
// Copies game/ and screenshots/ from this repository to the output
// directory and writes dossier.json with buildDossier from the kit library.
// Run locally with:  MAKEFUN_OUTPUT_DIR=out node main.ts

import {
  cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

function clearDirectoryContents(dir: string): void {
  // Empty the output directory entry by entry. The directory itself is
  // never removed: the grader owns it and may have it mounted.
  mkdirSync(dir, { recursive: true });
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function copyTreeInto(name: string): void {
  const source = join(repoRoot, name);
  if (!existsSync(source)) {
    throw new Error('missing ' + name + '/ beside main.ts');
  }
  cpSync(source, join(outputDir, name), { recursive: true });
}

clearDirectoryContents(outputDir);
copyTreeInto('game');
copyTreeInto('screenshots');

const dossier = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(outputDir, 'dossier.json'), dossier);
console.log('wrote game/, screenshots/ and dossier.json (' + dossier.length + ' bytes) to ' + outputDir);
