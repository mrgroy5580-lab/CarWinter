// ============================================================================
// Готовые модели построек (из public/assets/houses/): дома, избы, остановка,
// забор. Загружаются до старта; здесь — нормализация (низ на земле, центр по
// XZ, масштаб из таблицы) и расстановка по деревне и лесу в несколько рядов,
// чтобы дома не стояли в одну линию.
// ============================================================================

import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { WORLD } from './config.js';
import { hash2 } from './utils.js';
import { snowman } from './details.js';

// масштаб из измерения исходников (миллиметры / сантиметры → метры)
export const PROP_FILES = {
  house1: { url: '/assets/houses/House1.gltf', scale: 1.0 },
  house2: { url: '/assets/houses/House2.gltf', scale: 0.001 },
  cabin: { url: '/assets/houses/wooden_cabin.glb', scale: 0.01 },
  bus: { url: '/assets/houses/bus_stop_low_poly.glb', scale: 1.0 },
  fence: { url: '/assets/houses/fence.glb', scale: 1.0 },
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
  // в шаблоне держим исходную группу, клоны делаем через clone()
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

// ---------------------------------------------------------- деревня -------
export function placeVillage(road, group, models) {
  const [vf, vv] = WORLD.zones.village;
  const N = road.n;
  const put = (tpl, x, z, yaw) => {
    const o = clone(tpl);
    o.position.set(x, road.heightAt(x, z), z);
    o.rotation.y = yaw;
    group.add(o);
    return o;
  };
  const roadYawAt = (i) => Math.atan2(road.tanX[i], road.tanZ[i]);

  // ряды домов: первый у дороги, дальше — задние ряды, сдвинутые по длине
  const rows = [
    { d: WORLD.roadHalfWidth + 8.5, step: 0.0085, skip: 0.22 },
    { d: WORLD.roadHalfWidth + 24, step: 0.0105, skip: 0.3 },
    { d: WORLD.roadHalfWidth + 40, step: 0.0125, skip: 0.4 },
  ];
  rows.forEach((row, r) => {
    let k = 0;
    for (let t = vf + 0.012 + (r * 0.5) * row.step; t < vv - 0.012; t += row.step, k++) {
      if (hash2(k * 7.1 + r * 13, r + 3) < row.skip) continue;
      const side = (k + r) % 2 === 0 ? 1 : -1;
      const i = Math.floor(t * N) % N;
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const d = side * (row.d + (hash2(k, r + 17) - 0.5) * 3.6);
      const x = road.x[i] + nx * d, z = road.z[i] + nz * d;
      // выбор модели: в первом ряду — дома, в задних — дома и избы/срубы
      const pick = hash2(k * 3.3, r * 5.5 + 1);
      let tpl = models.house1;
      if (r === 0) tpl = pick < 0.75 ? models.house1 : models.house2;
      else if (r === 1) tpl = pick < 0.5 ? models.house1 : (pick < 0.8 ? models.cabin : models.house2);
      else tpl = pick < 0.4 ? models.cabin : (pick < 0.75 ? models.house1 : models.house2);
      if (!tpl) continue;
      const yaw = alignYaw(tpl, roadYawAt(i)) + (hash2(k, r + 41) - 0.5) * 0.6 + (side > 0 ? Math.PI : 0);
      put(tpl, x, z, yaw);
      // снеговик у каждого третьего дома (сбоку от входа)
      if (k % 3 === 0) {
        const sm = snowman(0.9);
        sm.position.set(x + nx * 2.2 * side, road.heightAt(x, z), z + nz * 2.2 * side);
        group.add(sm);
      }
    }
  });

  // остановка у въезда в деревню
  if (models.bus) {
    const i = Math.floor((vf - 0.008) * N) % N;
    const nx = road.tanZ[i], nz = -road.tanX[i];
    put(models.bus, road.x[i] + nx * (WORLD.roadHalfWidth + 2.6), road.z[i] + nz * (WORLD.roadHalfWidth + 2.6),
      alignYaw(models.bus, roadYawAt(i)));
  }

  // избы и срубы в лесу, редко, среди ёлок
  if (models.cabin) {
    for (let k = 0; k < 5; k++) {
      const t = 0.05 + k * 0.07 + hash2(k, 31) * 0.02;
      const i = Math.floor(t * N) % N;
      const side = k % 2 ? 1 : -1;
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const d = side * (WORLD.roadHalfWidth + 15 + hash2(k, 44) * 12);
      put(models.cabin, road.x[i] + nx * d, road.z[i] + nz * d, roadYawAt(i) + (hash2(k, 9) - 0.5) * 0.8);
    }
  }

  // штакетник из модели вдоль фасада каждого первого ряда
  if (models.fence) {
    const L = Math.max(0.5, models.fence.size.z > models.fence.size.x ? models.fence.size.z : models.fence.size.x);
    let k = 0;
    for (let t = vf + 0.012; t < vv - 0.012; t += rows[0].step, k++) {
      if (hash2(k * 7.1, 3) < rows[0].skip) continue;
      const side = k % 2 === 0 ? 1 : -1;
      const i = Math.floor(t * N) % N;
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const dFront = side * (rows[0].d - 2.8);
      const cx = road.x[i] + nx * dFront, cz = road.z[i] + nz * dFront;
      const yaw = roadYawAt(i);
      const count = Math.min(8, Math.floor(10 / L));
      for (let m = 0; m < count; m++) {
        const off = (m - (count - 1) / 2) * L;
        const x = cx + Math.sin(yaw) * off, z = cz + Math.cos(yaw) * off;
        put(models.fence, x, z, alignYaw(models.fence, yaw) - (models.fence.size.x > models.fence.size.z ? Math.PI / 2 : 0));
      }
    }
  }
}
