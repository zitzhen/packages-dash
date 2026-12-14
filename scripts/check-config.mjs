import { readFileSync } from 'node:fs';
import { getSources } from '../src/sources.js';

const sources = getSources();
if (sources.length !== 3) {
  throw new Error(`Expected 3 configured sources (zgs, zss, kss), got ${sources.length}`);
}

const wranglerRaw = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
if (!wranglerRaw.includes('"run_worker_first"') || !wranglerRaw.includes('"/api/*"')) {
  throw new Error('wrangler.jsonc must restrict run_worker_first to /api/*');
}

console.log(`Config OK (${sources.map((s) => s.id).join(', ')})`);
