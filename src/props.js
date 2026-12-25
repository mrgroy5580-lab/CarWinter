// ============================================================================
// Готовые модели построек (из public/assets/houses/): дома, избы, остановка.
// Загружаются до старта; здесь — нормализация (низ на земле, центр по XZ),
// приведение к единому масштабу по длине, и расстановка: каждый дом — со
// своим двором (штакетник с калиткой к дороге, фонарь у калитки, дорожка от
// дороги до крыльца, поленница, огород, кусты, снеговик).
// ============================================================================

import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { WORLD } from './config.js';
import { hash2, lerp } from './utils.js';
import { picketFence, snowman } from './details.js';

// масштаб из измерения исходников (миллиметры / сантиметры → метры)
export const PROP_FILES = {
  house1: { url: '/assets/houses/House1.gltf', scale: 1.0, len: 11 },   // ~2.6× машины (LADA ~4.2 м)
  house2: { url: '/assets/houses/House2.gltf', scale: 0.001, len: 11 },
  cabin: { url: '/assets/houses/wooden_cabin.glb', scale: 0.01, len: 8 },
  bus: { url: '/assets/houses/bus_stop_low_poly.glb', scale: 1.0, len: 0 },
  fence: { url: '/assets/houses/fence.glb', scale: 1.0, len: 0 },
};

// Нормализация: модель в группе, низ на y=0, центр в (0,0) по XZ.
function normalize(gltfScene, scale) {
  const root = new THREE.Group();
  root.add(gltfScene);
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const c = box.getCenter(new THREE.Vector3());
  root.position.set(-c.x, -box.min.y, -c.z);
  root.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  const wrap = new THREE.Group();
  wrap.add(root);
  return { obj: wrap, size };
}

// Загрузка всех шаблонов; при ошибке конкретной модели — без неё (null).
export async function loadHouseModels() {
  const out = {};
  await Promise.all(Object.entries(PROP_FILES).map(async ([key, f]) => {
    try {
      const g = await loadGLTF(f.url);
      out[key] = normalize(g.scene, f.scale);
    } catch (e) {
      console.warn('модель не загрузилась:', key, e?.message ?? e);
      out[key] = null;
    }
  }));
  return out;
}

const clone = (tpl) => tpl.obj.clone(true);

// Главная ось модели вдоль дороги: поворачиваем на π/2, если модель длиннее по X
function alignYaw(tpl, roadYaw) {
  const longX = tpl.size.x > tpl.size.z;
  return roadYaw + (longX ? Math.PI / 2 : 0);
}

// масштаб шаблона, чтобы длинная сторона стала targetLen (± вариация)
function fitScale(tpl, targetLen, rnd) {
  const L = Math.max(tpl.size.x, tpl.size.z);
  return (targetLen / L) * (0.95 + 0.1 * rnd);
}

// ----------------------------------------------------------- материалы ----
function makeMats(glowTex) {
  return {
    lamp: new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.8, metalness: 0.6 }),
    bulb: new THREE.MeshBasicMaterial({ color: 0xffd9a0 }),
    post: new THREE.CylinderGeometry(0.07, 0.1, 5.4, 6),
    arm: new THREE.BoxGeometry(1.1, 0.09, 0.09),
    bulbGeo: new THREE.SphereGeometry(0.14, 8, 6),
    glowGeo: new THREE.PlaneGeometry(7, 7),
    glowTex,
    path: new THREE.MeshStandardMaterial({ color: 0x7b8598, roughness: 1 }),
    garden: new THREE.MeshStandardMaterial({ color: 0xa3aebf, roughness: 1 }),
    log: new THREE.MeshStandardMaterial({ color: 0x5a4330, roughness: 1 }),
    shrub: new THREE.MeshStandardMaterial({ color: 0x2b3b33, roughness: 0.9 }),
    shrubCap: new THREE.MeshStandardMaterial({ color: 0xe3ebf5, roughness: 0.7 }),
    logGeo: new THREE.CylinderGeometry(0.14, 0.14, 1.6, 6),
    shrubGeo: new THREE.IcosahedronGeometry(0.9, 0),
    capGeo: new THREE.IcosahedronGeometry(0.6, 0),
  };
}

// фонарь у калитки: столб, рожок в сторону дороги (+Z локально), световое пятно
function addLamp(parent, x, z, mats, ctx) {
  const lamp = new THREE.Group();
  const post = new THREE.Mesh(mats.post, mats.lamp);
  post.position.y = 2.7;
  lamp.add(post);
  const arm = new THREE.Mesh(mats.arm, mats.lamp);
  arm.rotation.y = Math.PI / 2;
  arm.position.set(0, 5.3, 0.5);
  lamp.add(arm);
  const bulb = new THREE.Mesh(mats.bulbGeo, mats.bulb);
  bulb.position.set(0, 5.18, 1.0);
  lamp.add(bulb);
  const glow = new THREE.Mesh(mats.glowGeo, new THREE.MeshBasicMaterial({
    map: mats.glowTex, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffc47a,
  }));
  glow.rotation.x = -Math.PI / 2;
  glow.position.set(0, 0.06, 1.0);
  lamp.add(glow);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: mats.glowTex, color: 0xffd9a0, transparent: true, opacity: 0.65,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  halo.scale.set(2.4, 2.4, 1);
  halo.position.copy(bulb.position);
  lamp.add(halo);
  lamp.position.set(x, 0, z);
  parent.add(lamp);
  if (ctx?.lampGlows) ctx.lampGlows.push({ glow, halo });
}

// полоса утоптанного снега от дороги до дома: ленточка по лучу u от s0 до s1
function pathStrip(road, cx, cz, ux, uz, s0, s1, width, mat) {
  const steps = Math.max(2, Math.ceil(s1 - s0));
  const pos = [];
  const idx = [];
  const px = -uz, pz = ux; // перпендикуляр
  for (let j = 0; j <= steps; j++) {
    const s = lerp(s0, s1, j / steps);
    const x = cx + ux * s, z = cz + uz * s;
    const y = road.heightAt(x, z) + 0.05;
    pos.push(x + px * width / 2, y, z + pz * width / 2, x - px * width / 2, y, z - pz * width / 2);
    if (j < steps) {
      const a = j * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

// ---------------------------------------------------------- деревня -------
// range — сегмент посёлка {start, end} (индексы сэмплов); дома — по обе стороны
export function placeVillage(road, group, models, ctx = {}, range) {
  const vStart = range.start, vEnd = range.end;
  const N = road.n;
  const hw = WORLD.roadHalfWidth;
  const mats = makeMats(ctx.glowTex);
  const roadYawAt = (i) => Math.atan2(road.tanX[i], road.tanZ[i]);
  const normalAt = (i) => [road.tanZ[i], -road.tanX[i]];
  const put = (tpl, x, z, yaw, scale = 1) => {
    const o = clone(tpl);
    o.scale.setScalar(scale);
    o.position.set(x, road.heightAt(x, z), z);
    o.rotation.y = yaw;
    group.add(o);
    return o;
  };

  // ряды домов: первый у дороги, дальше — задние ряды
  const rows = [
    { d: hw + 12, step: 0.0115, skip: 0.22 },
    { d: hw + 30, step: 0.0135, skip: 0.3 },
    { d: hw + 50, step: 0.015, skip: 0.4 },
  ];
  let houseCount = 0;
  rows.forEach((row, r) => {
    let k = 0;
    // шаг в сэмплах (~2 м на сэмпл), сдвиг рядов — как у кольца
    const stepS = Math.max(1, Math.round(row.step * WORLD.samples));
    for (let i = vStart + 4 + r * 4; i < vEnd - 4; i += stepS, k++) {
      if (hash2(k * 7.1 + r * 13, r + 3) < row.skip) continue;
      const side = (k + r) % 2 === 0 ? 1 : -1;
      const [nx, nz] = normalAt(i);
      const d = row.d + (hash2(k, r + 17) - 0.5) * 3.2;
      const cx = road.x[i] + nx * side * d, cz = road.z[i] + nz * side * d;
      // u — от дома к дороге
      const ux = -nx * side, uz = -nz * side;

      // выбор модели
      const pick = hash2(k * 3.3, r * 5.5 + 1);
      let kind;
      if (r === 0) kind = pick < 0.6 ? 'house1' : 'house2';
      else if (r === 1) kind = pick < 0.45 ? 'house1' : (pick < 0.75 ? 'house2' : 'cabin');
      else kind = pick < 0.35 ? 'cabin' : (pick < 0.7 ? 'house1' : 'house2');
      const tpl = models[kind];
      if (!tpl) continue;
      const s = fitScale(tpl, PROP_FILES[kind].len, hash2(k, r + 61));
      const sx = tpl.size.x * s, sz = tpl.size.z * s;
      // дом развёрнут длинной осью вдоль дороги, иногда поперёк
      let yaw = alignYaw(tpl, roadYawAt(i)) + (hash2(k, r + 41) - 0.5) * 0.4;
      if (hash2(k, r + 77) < 0.3) yaw += Math.PI / 2;
      const house = put(tpl, cx, cz, yaw, s);
      houseCount++;

      // снеговик у каждого третьего дома — внутри двора (см. ниже)
      if (kind === 'cabin') continue; // срубы — без двора, стоят в лесу-опушке

      // двор: квадрат с калиткой на стороне дороги (+Z локально)
      const half = Math.hypot(sx, sz) / 2 + 1.8;
      const yard = new THREE.Group();
      yard.position.set(cx, road.heightAt(cx, cz), cz);
      yard.rotation.y = Math.atan2(ux, uz);
      const fence = picketFence(half, half, 2.4);
      yard.add(fence);
      // фонарь у калитки, с одной стороны
      addLamp(yard, 2.1, half - 0.9, mats, ctx);
      // поленница — в дальнем углу
      const logs = new THREE.InstancedMesh(mats.logGeo, mats.log, 12);
      const m4 = new THREE.Matrix4();
      let li = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 4; b++) {
        m4.compose(
          new THREE.Vector3(half - 2.6, 0.14 + a * 0.26, -half + 1.0 + b * 0.36),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
          new THREE.Vector3(1, 1, 1)
        );
        logs.setMatrixAt(li++, m4);
      }
      logs.instanceMatrix.needsUpdate = true;
      yard.add(logs);
      // огород — тёмно-серый снег с грядкой в заднем левом углу
      const garden = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.12, 4.2), mats.garden);
      garden.position.set(-half + 2.0, 0.06, -half + 3.2);
      yard.add(garden);
      // кусты с шапкой снега — у заднего правого края
      for (let q = 0; q < 2; q++) {
        const sh = new THREE.Mesh(mats.shrubGeo, mats.shrub);
        sh.scale.set(1.0, 0.7, 1.0);
        sh.position.set(-half + 1.1 + q * 1.8, 0.45, -half + 0.9);
        yard.add(sh);
        const cap = new THREE.Mesh(mats.capGeo, mats.shrubCap);
        cap.scale.set(1.0, 0.45, 1.0);
        cap.position.set(sh.position.x, 0.95, sh.position.z);
        yard.add(cap);
      }
      if (k % 3 === 0) {
        const sm = snowman(0.9);
        sm.position.set(-1.8, 0, half - 2.2);
        yard.add(sm);
      }
      group.add(yard);

      // дорожка от дороги до стены дома (лучом u)
      const ext = (sx / 2) * Math.abs(ux * Math.cos(yaw) - uz * Math.sin(yaw))
                + (sz / 2) * Math.abs(ux * Math.sin(yaw) + uz * Math.cos(yaw));
      const s1 = d - hw - 0.1;
      if (s1 > ext + 1.5) {
        group.add(pathStrip(road, cx, cz, ux, uz, ext * 0.9, s1, 1.2, mats.path));
      }
      void house;
    }
  });
  if (ctx.onCount) ctx.onCount(houseCount);

  // остановка у въезда в деревню — открытой стороной к дороге
  if (models.bus) {
    const i = vStart + 1;   // остановка у начала посёлка
    const [nx, nz] = normalAt(i);
    const off = hw + 2.6;
    put(models.bus, road.x[i] + nx * off, road.z[i] + nz * off,
      alignYaw(models.bus, roadYawAt(i)) + Math.PI);
  }

  // избы и срубы в лесу, редко, среди ёлок
  if (models.cabin) {
    for (let k = 0; k < 5; k++) {
      const t = 0.05 + k * 0.07 + hash2(k, 31) * 0.02;
      const i = Math.floor(t * N) % N;
      const side = k % 2 ? 1 : -1;
      const [nx, nz] = normalAt(i);
      const d = hw + 18 + hash2(k, 44) * 12;
      const s = fitScale(models.cabin, PROP_FILES.cabin.len, hash2(k, 5));
      put(models.cabin, road.x[i] + nx * side * d, road.z[i] + nz * side * d,
        roadYawAt(i) + (hash2(k, 9) - 0.5) * 0.8, s);
    }
  }
}
