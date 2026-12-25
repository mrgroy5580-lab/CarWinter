// Полный vehicle.load() в Node: FBX через локальный vite, DOM-заглушки.
// Проверяет: ориентацию модели, поиск колёс и материала корпуса, finite-позиции.
import * as THREE from 'three';

// ---- DOM-заглушки ----
const ctx2d = new Proxy({}, {
  get: (t, p) => {
    if (p === 'createRadialGradient' || p === 'createLinearGradient') {
      return () => ({ addColorStop() {} });
    }
    return () => undefined;
  },
  set: () => true,
});
const fakeEl = () => ({
  addEventListener() {}, removeEventListener() {},
  set src(v) {}, get src() { return ''; },
  style: {}, width: 0, height: 0,
  getContext: () => ctx2d,
});
globalThis.document = { createElementNS: fakeEl, createElement: fakeEl };
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.self = globalThis;
globalThis.devicePixelRatio = 1;
globalThis.ProgressEvent = class ProgressEvent {
  constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
};
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => '';

// ресолв путей модели в работающий dev-сервер
THREE.DefaultLoadingManager.setURLModifier((url) => {
  if (url.includes('2107.fbx')) return 'http://127.0.0.1:5173/model/2107.fbx';
  return url;
});

const { Road } = await import('../src/road.js');
const { Vehicle } = await import('../src/vehicle.js');

let fails = 0;
const ok = (c, m) => { if (c) console.log('  ✓', m); else { console.error('  ✗ FAIL:', m); fails++; } };

const road = new Road();
const v = new Vehicle({ add() {}, remove() {} }, road, 0xb8a888);
await v.load();

ok(!!v.bodyMat, `материал корпуса найден: ${v.bodyMat?.name}`);
ok(v.bodyMat && v.bodyMat.color.getHex() === 0xb8a888, 'цвет корпуса применён');
ok(v.wheels.length === 4, `4 колеса: ${v.wheels.length}`);
ok(v.wheels.every((w) => Number.isFinite(w.x) && Number.isFinite(w.z)), 'координаты колёс finite');
const front = v.wheels.filter((w) => w.front);
ok(front.length === 2 && front.every((w) => w.z > 0), `передние колёса z>0: [${front.map((w) => w.z.toFixed(2))}]`);
ok(v.wheels.every((w) => Math.abs(w.x) > 0.5), `колёса по бортам: [${v.wheels.map((w) => w.x.toFixed(2))}]`);

// габарит корпуса (только FBX — в bodyGroup ещё световые конусы)
const box = new THREE.Box3().setFromObject(v.fbx);
const size = box.getSize(new THREE.Vector3());
ok(Math.abs(size.z - 4.3) < 0.35, `длина ${size.z.toFixed(2)} м (~4.3)`);
ok(size.y > 1.2 && size.y < 1.9, `высота ${size.y.toFixed(2)} м`);

// постановка на дорогу и шаги физики с моделью
v.placeOnRoad(0.1, 0);
for (let i = 0; i < 60; i++) v.update(1 / 60);
ok(Number.isFinite(v.pos.y) && Number.isFinite(v.yaw), 'физика с моделью без NaN');
ok(Math.abs(v.speed) < 0.3, `стоит (v=${v.speed.toFixed(2)})`);

// прокрутка колёс визуально
v.input.throttle = 1;
for (let i = 0; i < 60; i++) v.update(1 / 60);
ok(v.wheels.some((w) => Math.abs(w.omega) > 0.5), 'колёса вращаются под тягой');
ok(v.bodyGroup.children.length > 3, `узлов в корпусе: ${v.bodyGroup.children.length}`);

console.log(fails === 0 ? '\nLOAD TEST OK' : `\nПРОВАЛЕНО: ${fails}`);
process.exit(fails ? 1 : 0);
