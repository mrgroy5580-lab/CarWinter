// ============================================================================
// Централизованная загрузка ассетов «в полном объёме»: GLTF/GLB сохраняют
// все PBR-материалы и текстуры, FBX — свои. Никаких ручных подмен.
// ============================================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

export const PATHS = {
  car: '/model/2107.fbx',
  signs: '/assets/signs/RoadSign.gltf',
  rocks: '/assets/rocks/snow_and_rocks_material.glb',
  snow: {
    base: '/assets/snow/textures/initialShadingGroup_baseColor.jpeg',
    mr: '/assets/snow/textures/initialShadingGroup_metallicRoughness.png',
    normal: '/assets/snow/textures/initialShadingGroup_normal.png',
  },
};

export function loadGLTF(url) {
  return new Promise((resolve, reject) => {
    new GLTFLoader().load(url, resolve, undefined, reject);
  });
}

export function loadFBX(url) {
  return new FBXLoader().loadAsync(url);
}

export function loadTexture(url, { repeat = 1, srgb = true } = {}) {
  const tex = new THREE.TextureLoader().load(url);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------------------------------------------------------------------------
// Библиотека дорожных знаков: из RoadSign.gltf достаём сборки (знак+стойка)
// по имени материала лица и клонируем их по одному.
// ---------------------------------------------------------------------------

// категории-контейнеры в gltf — выше них сборки искать нельзя
const CATEGORY = new Set([
  'RootNode', 'Circle_signs', 'Square_signs', 'Triangle_signs',
  'Indications', 'Forbidden', 'Speed_limit', 'Stop_signs', 'Indicative',
  'Sketchfab_model', '80cdbafeb8d74f5181727053cc9962f4.fbx',
  'Editeur_Cinema_4D', 'Cinema_4D',
]);

export class SignLibrary {
  constructor(gltfScene) {
    this.root = gltfScene;
    this._assemblies = new Map();   // имя материала → узел-сборка
    this._index();
  }

  _index() {
    const parent = new Map();
    this.root.traverse((n) => {
      for (const c of n.children || []) parent.set(c, n);
    });
    const matOf = (mesh) => {
      const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      return ms.map((m) => m?.name).filter(Boolean);
    };
    this.root.traverse((n) => {
      if (!n.isMesh) return;
      for (const name of matOf(n)) {
        if (this._assemblies.has(name)) continue;
        // поднимаемся к сборке: первый узел ниже категории
        let a = n;
        while (parent.has(a) && !CATEGORY.has(a.name)) a = parent.get(a);
        if (parent.has(a) && CATEGORY.has(a.name) && a !== n) {
          this._assemblies.set(name, a);
        } else if (!parent.has(a)) {
          this._assemblies.set(name, n);
        }
      }
    });
  }

  has(name) { return this._assemblies.has(name); }
  names() { return [...this._assemblies.keys()]; }

  // Клон сборки + автоподгонка масштаба/позиции + ориентация лица к дороге.
  // faceTo — единичный горизонтальный вектор, куда должно смотреть лицо знака.
  create(materialName, { height = 2.3, faceTo = null } = {}) {
    const asm = this._assemblies.get(materialName);
    if (!asm) return null;
    const clone = asm.clone(true);
    clone.updateMatrixWorld(true);

    // масштаб по высоте
    let box = new THREE.Box3().setFromObject(clone);
    const h = box.max.y - box.min.y || 1;
    const scale = height / h;
    const wrap = new THREE.Group();
    wrap.add(clone);
    clone.scale.setScalar(scale);
    clone.position.y = -box.min.y * scale;   // низ — на землю
    wrap.updateMatrixWorld(true);

    // ориентация: средний нормаль лица знака → toward road
    if (faceTo) {
      const n = this._faceNormal(clone);
      if (n) {
        const a0 = Math.atan2(n.x, n.z);
        const at = Math.atan2(faceTo.x, faceTo.z);
        wrap.rotation.y += at - a0;
      }
    }

    // если стойки в сборке нет (высота маленькая) — добавим столб
    box = new THREE.Box3().setFromObject(wrap);
    if (box.max.y < 1.4) {
      const poleH = height - box.max.y + 0.1;
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.045, poleH, 8),
        new THREE.MeshStandardMaterial({ color: 0x6a7076, roughness: 0.6, metalness: 0.6 })
      );
      pole.position.y = box.max.y - 0.05 + poleH / 2;
      const plateC = box.getCenter(new THREE.Vector3());
      pole.position.x = plateC.x; pole.position.z = plateC.z;
      wrap.add(pole);
      wrap.updateMatrixWorld(true);
      const b2 = new THREE.Box3().setFromObject(wrap);
      wrap.children[0].position.y -= b2.min.y;
    }
    return wrap;
  }

  // средний нормаль лицообразной поверхности (самая «гладкая» большая грань)
  _faceNormal(root) {
    const acc = new THREE.Vector3();
    const tmpN = new THREE.Vector3();
    const tmpV = new THREE.Vector3();
    let best = null, bestArea = 0;
    root.traverse((n) => {
      if (!n.isMesh || !n.geometry?.attributes?.normal) return;
      // считаем средний нормаль меша (лицо знака — диск/прямоугольник,
      // у него нормали доминируют в одном направлении)
      const nrm = n.geometry.attributes.normal;
      const sum = new THREE.Vector3();
      const step = Math.max(1, Math.floor(nrm.count / 400));
      for (let i = 0; i < nrm.count; i += step) {
        tmpN.fromBufferAttribute(nrm, i);
        sum.add(tmpN);
      }
      if (sum.lengthSq() < 1e-6) return;
      // площадь — приблизительно по масштабу
      const area = n.geometry.attributes.position.count * Math.abs(n.scale.x);
      // у лица нормаль «вверх» по Y почти отсутствует (диск вертикален)
      sum.normalize();
      if (Math.abs(sum.y) > 0.75) return;      // горизонтальные грани — не то
      if (area > bestArea) {
        bestArea = area;
        best = sum;
      }
    });
    if (!best) return null;
    // нормаль меша → мир
    best.clone();
    best.applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
    if (Math.abs(best.y) > 0.4) best.y = 0;
    return best.normalize();
  }
}

// ---------------------------------------------------------------------------
// Породы/валуны из snow_and_rocks_material.glb
// ---------------------------------------------------------------------------
export function prepareRocks(gltfScene) {
  const rocks = [];
  gltfScene.traverse((n) => {
    if (!n.isMesh) return;
    const m = n.material;
    if (m) {
      m.roughness = Math.min(1, (m.roughness ?? 0.8));
      m.emissive?.setHex(0x000000);   // ночью светиться не должно
      m.emissiveIntensity = 0;
      m.needsUpdate = true;
    }
    const part = n.clone();
    part.material = m;
    rocks.push(part);
  });
  return rocks;
}
