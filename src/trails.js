// ============================================================================
// Постоянные следы колёс: лента-кольцевой буфер поверх снега. Глубокий снег
// оставляет тёмную вмятую колею, укатанный/лёд — глянцевый бликующий след.
// ============================================================================

import * as THREE from 'three';

const STEP = 0.32;     // минимальный шаг добавления сегмента

export class Trails {
  constructor(scene, { maxLeaves = 2200, heightAt = null } = {}) {
    this.max = maxLeaves;
    this.heightAt = heightAt;

    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(this.max * 6 * 3);
    const normals = new Float32Array(this.max * 6 * 3);
    const colors = new Float32Array(this.max * 6 * 4);
    for (let i = 0; i < this.max * 6; i++) {
      positions[i * 3 + 1] = -9999;
      normals[i * 3 + 1] = 1;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      roughness: 0.35,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);

    this.head = 0;
    this.last = [null, null, null, null];
    this.lastD = [null, null, null, null];
  }

  // i — индекс колеса (0..3). surf: 'deep' | 'ice' | 'packed' | 'snow'
  wheel(i, x, z, surf, depth = 0) {
    const prev = this.last[i];
    if (prev) {
      const dx = x - prev.x, dz = z - prev.z;
      if (dx * dx + dz * dz < STEP * STEP) return;
    }
    const dir = this.lastD[i] || { x: 1, z: 0 };
    if (prev) {
      const l = Math.hypot(dir.x, dir.z) || 1;
      dir.x = dir.x * 0.6 + ((x - prev.x) / l) * 0.4;
      dir.z = dir.z * 0.6 + ((z - prev.z) / l) * 0.4;
    }
    const dl = Math.hypot(dir.x, dir.z) || 1;
    const px = -dir.z / dl, pz = dir.x / dl;   // перпендикуляр

    let r, g, b, a;
    if (surf === 'deep') {
      r = 0.55; g = 0.63; b = 0.78; a = 0.5 + depth * 0.3;
    } else if (surf === 'ice') {
      r = 0.55; g = 0.66; b = 0.80; a = 0.62;
    } else {
      r = 0.30; g = 0.36; b = 0.47; a = 0.72;   // глянцевая колея
    }
    const hw = 0.14 + depth * 0.06;
    const y = (this.heightAt ? this.heightAt(x, z) : 0) + 0.03;
    const from = prev || { x, z };

    const P = this.geo.attributes.position;
    const C = this.geo.attributes.color;
    const base = this.head * 6;
    P.setXYZ(base + 0, from.x + px * hw, y, from.z + pz * hw);
    P.setXYZ(base + 1, from.x - px * hw, y, from.z - pz * hw);
    P.setXYZ(base + 2, x + px * hw, y, z + pz * hw);
    P.setXYZ(base + 3, x - px * hw, y, z - pz * hw);
    P.setXYZ(base + 4, x + px * hw, y, z + pz * hw);
    P.setXYZ(base + 5, from.x - px * hw, y, from.z - pz * hw);
    for (let v = 0; v < 6; v++) C.setXYZW(base + v, r, g, b, a);
    P.needsUpdate = true; C.needsUpdate = true;

    this.head = (this.head + 1) % this.max;
    this.last[i] = { x, z };
    this.lastD[i] = dir;
    const drawn = this.head === 0 ? this.max : this.head;
    this.geo.setDrawRange(0, drawn * 6);
  }

  reset() {
    this.last = [null, null, null, null];
    const P = this.geo.attributes.position;
    for (let i = 0; i < P.count; i++) P.setXYZ(i, 0, -9999, 0);
    P.needsUpdate = true;
    this.head = 0;
    this.geo.setDrawRange(0, 0);
  }
}
