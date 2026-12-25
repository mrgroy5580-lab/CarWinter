// Столкновение машины со стволом: ствол впереди на пути — машина не должна пройти сквозь него
import * as THREE from 'three';
import { Road } from '../src/road.js';
import { Vehicle } from '../src/vehicle.js';
import { Obstacles } from '../src/obstacles.js';

const road = new Road();
const v = new Vehicle({ add() {}, remove() {} }, road, 0x888888);
const halfT = 0.7, halfL = 1.2;
for (const [x, z] of [[halfT, halfL], [-halfT, halfL], [halfT, -halfL], [-halfT, -halfL]]) {
  v.wheels.push({
    x, z, front: z > 0, right: x > 0,
    pivot: { position: {}, rotation: {} }, spin: { rotation: {} },
    omega: 0, comp: 0.12, Fz: 0, surf: null,
    contact: new THREE.Vector3(), spinAngle: 0, Flx: 0, Fty: 0,
  });
}
v.placeOnRoad(0.3, 0);
const obs = new Obstacles(12);
const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
// ствол на 12 м впереди, точно по оси движения
const tx = v.pos.x + fx * 12, tz = v.pos.z + fz * 12;
obs.add(tx, tz, 0.3);
v.obstacles = obs;
v.input.throttle = 1;

let minDist = Infinity, penetrated = false;
for (let i = 0; i < 600; i++) {
  v.update(1 / 60);
  const d = Math.hypot(v.pos.x - tx, v.pos.z - tz);
  minDist = Math.min(minDist, d);
  if (d < 0.3 + 0.95 - 0.05) penetrated = true;
}
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (!c) fails++; };
console.log('minDist to trunk', minDist.toFixed(3), 'speed', v.speed.toFixed(2));
ok(!penetrated, 'машина не проходит сквозь ствол');
ok(minDist > 0.9, `расстояние до ствола не меньше радиуса корпуса: ${minDist.toFixed(2)} м`);
if (fails) { console.log(`TREES: ${fails} FAIL`); process.exit(1); }
console.log('TREES OK');
