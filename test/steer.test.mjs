// Направление поворота: D (input.steer = +1) — вправо. Вперёд = (sin yaw, cos yaw), вправо = (−cos yaw, sin yaw).
import * as THREE from 'three';
import { Road } from '../src/road.js';
import { Vehicle } from '../src/vehicle.js';
import { PHYS } from '../src/config.js';

const road = new Road();
const v = new Vehicle({ add() {}, remove() {} }, road, 0x888888);
const halfT = PHYS.track / 2, halfL = PHYS.wheelbase / 2;
for (const [x, z] of [[halfT, halfL], [-halfT, halfL], [halfT, -halfL], [-halfT, -halfL]]) {
  v.wheels.push({
    x, z, front: z > 0, right: x > 0,
    pivot: { position: {}, rotation: {} }, spin: { rotation: {} },
    omega: 0, comp: 0.12, Fz: 0, surf: null,
    contact: new THREE.Vector3(), spinAngle: 0, Flx: 0, Fty: 0,
  });
}
v.placeOnRoad(0.3, 0);
const yaw0 = v.yaw;
const right0 = { x: -Math.cos(yaw0), z: Math.sin(yaw0) }; // единичный вправо

// едем вперёд с рулём вправо
v.input.throttle = 0.6;
v.input.steer = 1; // D
let lat = 0;
for (let i = 0; i < 240; i++) {
  v.update(1 / 60);
  const dx = v.pos.x - (v._sx ?? (v._sx = v.pos.x));
  const dz = v.pos.z - (v._sz ?? (v._sz = v.pos.z));
}
// смещение от прямой: проекция на начальный «вправо»
lat = (v.pos.x - v._sx) * right0.x + (v.pos.z - v._sz) * right0.z;
const dYaw = ((v.yaw - yaw0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
console.log('D: dYaw=', dYaw.toFixed(3), 'lat=', lat.toFixed(2), 'steerAngle=', v.steerAngle.toFixed(3));

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ FAIL: ') + m); if (!c) fails++; };
ok(v.steerAngle < -0.1, 'D → угол руля вправо (отрицательный в физике)');
ok(dYaw < -0.15, `D → поворот вправо (yaw убывает): ${dYaw.toFixed(3)}`);
ok(lat > 0.5, `D → уходим вправо от траектории: ${lat.toFixed(2)} м`);

// влево
const v2 = new Vehicle({ add() {}, remove() {} }, road, 0x888888);
for (const [x, z] of [[halfT, halfL], [-halfT, halfL], [halfT, -halfL], [-halfT, -halfL]]) {
  v2.wheels.push({
    x, z, front: z > 0, right: x > 0,
    pivot: { position: {}, rotation: {} }, spin: { rotation: {} },
    omega: 0, comp: 0.12, Fz: 0, surf: null,
    contact: new THREE.Vector3(), spinAngle: 0, Flx: 0, Fty: 0,
  });
}
v2.placeOnRoad(0.3, 0);
const yaw2 = v2.yaw;
const right2 = { x: -Math.cos(yaw2), z: Math.sin(yaw2) };
v2.input.throttle = 0.6; v2.input.steer = -1; // A — влево
for (let i = 0; i < 240; i++) v2.update(1 / 60);
const dYaw2 = ((v2.yaw - yaw2 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
const lat2 = (v2.pos.x - v2._sx ?? 0);
console.log('A: dYaw=', dYaw2.toFixed(3));
ok(dYaw2 > 0.15, `A → поворот влево (yaw растёт): ${dYaw2.toFixed(3)}`);

console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'STEER OK');
process.exit(fails ? 1 : 0);
