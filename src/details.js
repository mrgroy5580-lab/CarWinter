// ============================================================================
// Мелкие детали мира: мост (перила, опоры, лёд реки), столбы с проводами у
// деревни, снеговики и штакетные заборы вокруг дворов.
// Все высоты берутся из Road.heightAt — мост и столбы стоят на том же рельефе,
// что и физика.
// ============================================================================

import * as THREE from 'three';
import { RIVER_DEPTH } from './road.js';

const WOOD = 0x6b5538;
const WOOD_DARK = 0x4a3a28;
const SNOW_MAT_HEX = 0xeef3fa;

// направление сегмента (dx, dz) → поворот вокруг Y, чтобы локальный +X шёл вдоль него
const yawOf = (dx, dz) => Math.atan2(-dz, dx);

// ---------------------------------------------------------------- мост -----
export function buildBridge(road, scene) {
  const g = new THREE.Group();
  const { i0, i1, c } = road.bridge;
  const N = road.n;
  const woodMat = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.95 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x5d6168, roughness: 0.9 });

  // перила вдоль обоих краёв проезжей, с шагом 3 сэмпла
  const span = [];
  for (let k = -2; k <= 14 + 2; k += 3) span.push((i0 + k + N) % N);
  span.push(i1 % N);
  const railGeo = new THREE.BoxGeometry(1, 0.1, 0.1);
  const postGeo = new THREE.BoxGeometry(0.12, 1.05, 0.12);
  for (const side of [-1, 1]) {
    for (let k = 0; k < span.length; k++) {
      const i = span[k];
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const lat = road.halfW[i] + 0.35;
      const x = road.x[i] + nx * side * lat, z = road.z[i] + nz * side * lat;
      const y = road.h[i] + 0.55;
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(x, y, z);
      g.add(post);
      // верхняя перекладина до следующего столба
      if (k + 1 < span.length) {
        const j = span[k + 1];
        const x2 = road.x[j] + road.tanZ[j] * side * (road.halfW[j] + 0.35);
        const z2 = road.z[j] - road.tanX[j] * side * (road.halfW[j] + 0.35);
        const len = Math.hypot(x2 - x, z2 - z);
        const rail = new THREE.Mesh(railGeo, woodMat);
        rail.scale.set(len, 1, 1);
        rail.position.set((x + x2) / 2, y + 0.45, (z + z2) / 2);
        rail.rotation.y = yawOf(x2 - x, z2 - z);
        g.add(rail);
        const mid = new THREE.Mesh(railGeo, woodMat);
        mid.scale.set(len, 1, 1);
        mid.position.set((x + x2) / 2, y + 0.12, (z + z2) / 2);
        mid.rotation.y = yawOf(x2 - x, z2 - z);
        g.add(mid);
      }
    }
  }

  // опоры: по два столба с каждой стороны у концов плоского участка
  for (const i of [i0, i1 % N]) {
    for (const side of [-1, 1]) {
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const lat = road.halfW[i] + 1.6;
      const x = road.x[i] + nx * side * lat, z = road.z[i] + nz * side * lat;
      const bed = road.heightAt(x, z);
      const top = road.h[i] - 0.1;
      if (top <= bed + 0.2) continue;
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.7, top - bed, 0.7), concrete);
      col.position.set(x, (top + bed) / 2, z);
      g.add(col);
    }
  }

  // лёд реки: ровная плоскость на уровне самого низкого места русла в пределах моста
  let bedMin = Infinity;
  for (let k = i0; k <= i1 + 2; k++) bedMin = Math.min(bedMin, road.h[k % N] - RIVER_DEPTH);
  const iceGeo = new THREE.PlaneGeometry(130, 34);
  iceGeo.rotateX(-Math.PI / 2);
  const iceMat = new THREE.MeshStandardMaterial({
    color: 0x9fb8c8, roughness: 0.18, metalness: 0.25, transparent: true, opacity: 0.92,
  });
  const ice = new THREE.Mesh(iceGeo, iceMat);
  const nxc = road.tanZ[c], nzc = -road.tanX[c];
  ice.position.set(road.x[c], bedMin + 0.04, road.z[c]);
  ice.rotation.y = Math.atan2(-nzc, nxc);
  ice.receiveShadow = true;
  g.add(ice);

  scene.add(g);
  return g;
}

// ------------------------------------------------- столбы с проводами -----
// Столбы вдоль деревни, провода между ними — провисающей цепной линией
export function buildPowerLine(road, scene, fromT, toT) {
  const g = new THREE.Group();
  const N = road.n;
  const i0 = Math.floor(fromT * N), i1 = Math.floor(toT * N);
  const poleMat = new THREE.MeshStandardMaterial({ color: WOOD_DARK, roughness: 1 });
  const poleGeo = new THREE.CylinderGeometry(0.12, 0.17, 7.6, 7);
  const armGeo = new THREE.BoxGeometry(2.0, 0.14, 0.14);
  const poles = [];
  for (let i = i0; i <= i1; i += 12) {
    const idx = i % N;
    const side = 1;
    const nx = road.tanZ[idx], nz = -road.tanX[idx];
    const lat = road.halfW[idx] + 1.7;
    const x = road.x[idx] + nx * side * lat, z = road.z[idx] + nz * side * lat;
    const y = road.heightAt(x, z);
    const pole = new THREE.Group();
    pole.position.set(x, y, z);
    const shaft = new THREE.Mesh(poleGeo, poleMat);
    shaft.position.y = 3.8;
    pole.add(shaft);
    const arm = new THREE.Mesh(armGeo, poleMat);
    arm.position.y = 7.1;
    arm.rotation.y = yawOf(nx, nz);   // поперёк дороги
    pole.add(arm);
    g.add(pole);
    // три провода: концы траверсы и центр
    poles.push({ x, y: y + 7.1, z, nx, nz });
  }
  // провода между соседними столбами
  const wirePts = [];
  const offs = [-0.9, 0, 0.9];
  for (let k = 0; k + 1 < poles.length; k++) {
    const a = poles[k], b = poles[k + 1];
    for (const o of offs) {
      const ax = a.x + a.nx * o, az = a.z + a.nz * o;
      const bx = b.x + b.nx * o, bz = b.z + b.nz * o;
      const ay = a.y, by = b.y;
      const steps = 12;
      for (let s = 0; s < steps; s++) {
        const t0 = s / steps, t1 = (s + 1) / steps;
        const sag = 0.7;
        const p = (t, x0, x1, y0, y1) => [
          x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t), 0,
        ];
        const q0 = p(t0, ax, bx, ay, by), q1 = p(t1, ax, bx, ay, by);
        wirePts.push(
          ax + (bx - ax) * t0, q0[1], az + (bz - az) * t0,
          ax + (bx - ax) * t1, q1[1], az + (bz - az) * t1,
        );
      }
    }
  }
  if (wirePts.length) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1b1f26 }));
    g.add(wires);
  }
  scene.add(g);
  return g;
}

// ------------------------------------------------------- снеговик ---------
// Локальный центр — у основания. Высота ~1.9 м.
export function snowman(scale = 1) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: SNOW_MAT_HEX, roughness: 0.6 });
  const coal = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });
  const carrot = new THREE.MeshStandardMaterial({ color: 0xd9732a, roughness: 0.7 });
  const parts = [[0.55, 0.55], [0.4, 1.3], [0.27, 1.95]];
  for (const [r, y] of parts) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), white);
    b.position.y = y * 0.85;
    b.scale.set(1, 0.95, 1);
    g.add(b);
  }
  // глаза и пуговицы
  for (const sx of [-0.09, 0.09]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), coal);
    e.position.set(sx, 1.99, 0.24);
    g.add(e);
  }
  for (const y of [1.34, 1.2]) {
    const bt = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 5), coal);
    bt.position.set(0, y, 0.37);
    g.add(bt);
  }
  // морковный нос
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 6), carrot);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, 1.92, 0.36);
  g.add(nose);
  // ведро-шапка
  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 12), coal);
  hatBrim.position.y = 2.25;
  g.add(hatBrim);
  const hatTop = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.4, 12), coal);
  hatTop.position.y = 2.46;
  g.add(hatTop);
  g.scale.setScalar(scale);
  return g;
}

// ------------------------------------------- штакетный забор вокруг двора --
// Прямоугольник вокруг дома (локальные координаты дома). Ворота — с фасада (+Z).
export function picketFence(a, b, gate = 2.4) {
  const g = new THREE.Group();
  const picketMat = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 1 });
  const capMat = new THREE.MeshStandardMaterial({ color: SNOW_MAT_HEX, roughness: 0.8 });
  const railMat = new THREE.MeshStandardMaterial({ color: WOOD_DARK, roughness: 1 });
  // сегменты периметра: (x0,z0)→(x1,z1); фасадная сторона — с разрывом
  const segs = [
    [[-a, -b], [a, -b]],
    [[a, -b], [a, b]],
    [[a, b], [gate / 2, b]],
    [[-gate / 2, b], [-a, b]],
    [[-a, b], [-a, -b]],
  ];
  const picketGeo = new THREE.BoxGeometry(0.09, 1.0, 0.025);
  const capGeo = new THREE.BoxGeometry(0.11, 0.06, 0.04);
  const spacing = 0.2;
  const pickets = [];
  const caps = [];
  for (const [[x0, z0], [x1, z1]] of segs) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.floor(len / spacing);
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    const yaw = yawOf(dx, dz);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      pickets.push([x, z, yaw]);
    }
    // две горизонтальные рейки
    for (const y of [0.3, 0.78]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.03), railMat);
      rail.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      rail.rotation.y = yaw;
      g.add(rail);
    }
  }
  const pg = new THREE.InstancedMesh(picketGeo, picketMat, pickets.length);
  const cg = new THREE.InstancedMesh(capGeo, capMat, pickets.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
  pickets.forEach(([x, z, yaw], i) => {
    q.setFromAxisAngle(up, yaw);
    p.set(x, 0.5, z);
    m.compose(p, q, s);
    pg.setMatrixAt(i, m);
    p.set(x, 1.02, z);
    m.compose(p, q, s);
    cg.setMatrixAt(i, m);
    caps.push(i);
  });
  pg.instanceMatrix.needsUpdate = true;
  cg.instanceMatrix.needsUpdate = true;
  g.add(pg, cg);
  return g;
}
