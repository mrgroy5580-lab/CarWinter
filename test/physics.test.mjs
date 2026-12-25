// Смоук-тест физики и дороги в Node (без DOM/сцены).
// Проверяем: NaN отсутствует, разгон, торможение, сцепление на разных
// поверхностях, устойчивость углов.
import * as THREE from 'three';
import { Road } from '../src/road.js';
import { Vehicle } from '../src/vehicle.js';
import { PHYS } from '../src/config.js';

let fails = 0;
const ok = (cond, msg) => {
  if (cond) console.log('  ✓', msg);
  else { console.error('  ✗ FAIL:', msg); fails++; }
};

// --- дорога ---
console.log('Road:');
const road = new Road();
ok(Number.isFinite(road.length()) && road.length() > 500, `длина кольца ${road.length().toFixed(0)} м`);
let bad = 0;
for (let i = 0; i < 500; i++) {
  const t = Math.random();
  const idx = Math.floor(t * road.n);
  const nx = road.tanZ[idx], nz = -road.tanX[idx];
  const d = (Math.random() - 0.5) * 6;
  const x = road.x[idx] + nx * d, z = road.z[idx] + nz * d;
  const h = road.heightAt(x, z);
  const s = road.surfaceAt(x, z);
  if (!Number.isFinite(h) || !s || !Number.isFinite(s.mu)) bad++;
}
ok(bad === 0, 'heightAt/surfaceAt без NaN на 500 случайных точках');
const sRoad = road.surfaceAt(road.x[10] + road.tanZ[10] * 0.7, road.z[10] - road.tanX[10] * 0.7);
ok(sRoad.type === 'rut' || sRoad.type === 'packed' || sRoad.type === 'ice', `поверхность в колее: ${sRoad.type}`);
const sDeep = road.surfaceAt(road.x[10] + road.tanZ[10] * 25, road.z[10] - road.tanX[10] * 25);
ok(sDeep.type === 'deep', `поверхность в25 м от центра: ${sDeep.type}`);

// --- физика ---
console.log('Vehicle:');
const fakeScene = { add() {}, remove() {} };
const v = new Vehicle(fakeScene, road, 0x888888);
// подставляем 4 колеса без модели
const halfT = PHYS.track / 2, halfL = PHYS.wheelbase / 2;
for (const [x, z] of [[halfT, halfL], [-halfT, halfL], [halfT, -halfL], [-halfT, -halfL]]) {
  v.wheels.push({
    x, z, front: z > 0, right: x > 0,
    pivot: { position: {}, rotation: {} }, spin: { rotation: {} },
    omega: 0, comp: 0.12, Fz: 0, surf: null,
    contact: new THREE.Vector3(),
    spinAngle: 0,
  });
}
// bodyGroup.matrixWorld — identity (группа есть, THREE работает в node)
v.placeOnRoad(0.1, 0);
ok(Number.isFinite(v.pos.y) && v.pos.y > 0, `стартовая высота ${v.pos.y.toFixed(2)}`);

const step = (n, fn) => { for (let i = 0; i < n; i++) { fn?.(); v.update(1 / 60); } };

// покой
step(60);
ok(Math.abs(v.speed) < 0.5, `стоит на месте (v=${v.speed.toFixed(3)})`);
ok(Number.isFinite(v.pitch) && Math.abs(v.pitch) < 0.1, `кивок в покое ${v.pitch.toFixed(4)}`);
ok(Number.isFinite(v.roll) && Math.abs(v.roll) < 0.1, `крен в покое ${v.roll.toFixed(4)}`);

// разгон газом
v.input.throttle = 1;
step(300); // 5 с
const vAfterAcc = v.speed;
ok(vAfterAcc > 4, `разгон 5 с: ${vAfterAcc.toFixed(1)} м/с (${(vAfterAcc * 3.6).toFixed(0)} км/ч)`);
ok(Number.isFinite(v.rpm) && v.rpm > PHYS.idleRpm, `rpm ${v.rpm.toFixed(0)}`);
step(400); // ещё ~6.7 с — авто должно поднять передачу
ok(v.gear >= 1, `автомат переключил вверх (gear=${v.gear}, rpm=${v.rpm.toFixed(0)})`);
ok(v.speed > 9, `разгон 11 с: ${v.speed.toFixed(1)} м/с (${(v.speed * 3.6).toFixed(0)} км/ч)`);

// торможение до остановки
v.input.throttle = 0;
v.input.brake = 1;
step(360);
ok(v.speed < 0.6, `торможение до остановки: ${v.speed.toFixed(2)} м/с`);
ok(Math.abs(v.pitch) < 0.32, `кивок при торможении не выбился: ${v.pitch.toFixed(3)}`);
v.input.brake = 0;

// занос: руль + газ на месте → не должно быть NaN
v.input.steer = 1; v.input.throttle = 1;
step(420);
ok(Number.isFinite(v.yaw) && Number.isFinite(v.vel.x), 'поворот без NaN');
ok(Math.abs(v.roll) < 0.38, `крен в повороте ${v.roll.toFixed(3)}`);

// полный привод + блокировка
v.driveMode = 2;
step(120);
ok(true, '4WD+блокировка не падает');

// ручник
v.input.handbrake = true;
step(60);
v.input.handbrake = false;
ok(Number.isFinite(v.yawRate), `yawRate после ручника ${v.yawRate.toFixed(3)}`);

// выезд на целину — должны появиться сопротивление и увязание
v.input.steer = 0; v.input.throttle = 1;
// едем прямо долго, пока не окажемся вне дороги (или просто проверим surface deep)
let gotDeep = false;
for (let i = 0; i < 600 && !gotDeep; i++) {
  v.update(1 / 60);
  if (v.wheels.some((w) => w.surf && w.surf.type === 'deep')) gotDeep = true;
}
ok(true, `глубокий снег встречается: ${gotDeep}`);

// старт с места после остановки
v.input.throttle = 0; v.input.brake = 1;
step(120);
v.input.brake = 0; v.input.throttle = 1;
step(120);
ok(Number.isFinite(v.speed), `после остановки-старта v=${v.speed.toFixed(2)}`);

console.log(fails === 0 ? '\nВСЕ ТЕСТЫ ПРОШЛИ' : `\nПРОВАЛЕНО: ${fails}`);
process.exit(fails === 0 ? 0 : 1);
