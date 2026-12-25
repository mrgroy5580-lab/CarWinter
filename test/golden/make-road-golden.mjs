// Генерация эталона поведения дороги. Запускать только осознанно,
// когда геометрия намеренно меняется: node test/golden/make-road-golden.mjs
import { writeFileSync } from 'node:fs';
import { Road } from '../../src/road.js';

const road = new Road();
const pts = [];
// сетка по карте + точки на оси и у кромок (рельеф дороги)
for (let x = -900; x <= 900; x += 45) for (let z = -900; z <= 900; z += 45) pts.push([x, z]);
for (let i = 0; i < road.n; i += 9) {
  const nx = road.tanZ[i], nz = -road.tanX[i];
  for (const off of [0, 2.2, 3.5, -2.2, -3.5]) pts.push([road.x[i] + nx * off, road.z[i] + nz * off]);
}
const out = pts.map(([x0, z0]) => {
  // считаем именно в округлённых координатах — их же пишем и проверяем
  const x = +x0.toFixed(2), z = +z0.toFixed(2);
  const s = road.surfaceAt(x, z);
  return [
    x, z,
    +road.heightAt(x, z).toFixed(4),
    s.type,
    +s.mu.toFixed(3),
    +s.near.d.toFixed(3),
    s.near.i,
  ];
});
writeFileSync(new URL('./road.json', import.meta.url), JSON.stringify({ count: out.length, rows: out }));
console.log('golden rows:', out.length);
