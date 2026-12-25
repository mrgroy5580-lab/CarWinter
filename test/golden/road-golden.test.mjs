// Сравнение поведения дороги с эталоном (test/golden/road.json).
import { readFileSync } from 'node:fs';
import { Road } from '../../src/road.js';

const gold = JSON.parse(readFileSync(new URL('./road.json', import.meta.url), 'utf8'));
const road = new Road();
let fails = 0;
for (const [x, z, h, type, mu, d, i] of gold.rows) {
  const s = road.surfaceAt(x, z);
  const hh = road.heightAt(x, z);
  const ok = Math.abs(hh - h) < 1e-3 && s.type === type && Math.abs(s.near.d - d) < 1e-2 && s.near.i === i;
  if (!ok) { if (fails < 5) console.log('MISMATCH', { x, z, h, hh, type, got: s.type, d, gd: s.near.d }); fails++; }
}
if (fails) { console.log(`ROAD GOLDEN FAIL ${fails}/${gold.rows.length}`); process.exit(1); }
console.log(`ROAD GOLDEN OK (${gold.rows.length} points)`);
