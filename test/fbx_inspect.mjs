// Инспекция FBX в Node: имена узлов, материалы, колёса, ориентация.
import fs from 'node:fs';
import * as THREE from 'three';

// минимальный DOM-заглушек для TextureLoader
const fakeEl = () => ({
  addEventListener() {}, removeEventListener() {},
  set src(v) {}, get src() { return ''; },
  style: {}, width: 0, height: 0,
});
globalThis.document = { createElementNS: fakeEl, createElement: fakeEl };
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => '';

const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const buf = fs.readFileSync(new URL('../public/model/2107.fbx', import.meta.url));
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const loader = new FBXLoader();
const fbx = loader.parse(ab, '');

const mats = new Set();
const wheels = [];
const frontHints = [];
const rearHints = [];
let meshCount = 0;
fbx.traverse((o) => {
  if (o.isMesh) {
    meshCount++;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of ms) if (m) mats.add(m.name || '(unnamed)');
  }
  const n = (o.name || '').toLowerCase();
  if (/bump_front|bonnet|windscreen|front_bump/.test(n)) frontHints.push(o.name);
  if (/bump_rear|boot|rear_bump/.test(n)) rearHints.push(o.name);
  if (/wheel/i.test(n)) wheels.push(`${o.name} @ ${o.position.toArray().map((v) => v.toFixed(1)).join(',')}`);
});

const box = new THREE.Box3().setFromObject(fbx);
const size = box.getSize(new THREE.Vector3());
console.log('bbox size (units):', size.toArray().map((v) => v.toFixed(2)).join(' x '));
console.log('materials:', [...mats].join(' | '));
console.log('wheel nodes:'); for (const w of wheels) console.log('  ', w);
console.log('front hints:', frontHints.join(' , ') || '—');
console.log('rear hints:', rearHints.join(' , ') || '—');
console.log('mesh count:', meshCount);

// где узлы front/rear по Z
const probe = (arr) => {
  for (const name of arr) {
    let found = null;
    fbx.traverse((o) => { if (!found && o.name === name) found = o; });
    if (found) {
      const wp = new THREE.Vector3();
      found.getWorldPosition(wp);
      console.log(`  ${name}: z=${wp.z.toFixed(2)} x=${wp.x.toFixed(2)}`);
    }
  }
};
console.log('front node positions:'); probe(frontHints);
console.log('rear node positions:'); probe(rearHints);

// --- каждый меш: имя, материалы, центр ---
console.log('--- meshes ---');
fbx.traverse((o) => {
  if (!o.isMesh) return;
  const ms = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => m?.name).join('+');
  const b = new THREE.Box3().setFromObject(o);
  const c = b.getCenter(new THREE.Vector3());
  const s = b.getSize(new THREE.Vector3());
  console.log(`  ${o.name.padEnd(16)} [${ms.padEnd(24)}] center=(${c.x.toFixed(1)},${c.y.toFixed(1)},${c.z.toFixed(1)}) size=(${s.x.toFixed(1)},${s.y.toFixed(1)},${s.z.toFixed(1)})`);
});
