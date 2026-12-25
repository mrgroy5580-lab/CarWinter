// ============================================================================
// Процедурные заснеженные деревья: ели, сосны, голые стволы без кроны и берёзы.
// Каждый тип — несколько вариантов геометрии (детерминированный генератор),
// снег кладётся на верхние поверхности по нормалям (вершинные цвета), чтобы
// без текстур выглядеть как припорошённая хвоя и ветки.
// ============================================================================

import * as THREE from 'three';

const SNOW = new THREE.Color(0xeef3fa);

// детерминированный ГСЧ (mulberry32): одинаковые деревья при каждом запуске
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// неровный край: случайный сдвиг вершин (общий для одной вершины индекса)
function ragged(geo, amt, r) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setX(i, p.getX(i) * (1 + (r() - 0.5) * amt));
    p.setZ(i, p.getZ(i) * (1 + (r() - 0.5) * amt));
    p.setY(i, p.getY(i) + (r() - 0.5) * amt * 0.5);
  }
  geo.computeVertexNormals();
  return geo;
}

// Склейка частей в одну геометрию. Цвет вершины: базовый цвет части, снег —
// там, где нормаль смотрит вверх (s = снежность части 0..1).
function bake(parts, r) {
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    return { g, p };
  });
  let total = 0;
  for (const { g } of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const base = new THREE.Color();
  const c = new THREE.Color();
  let o = 0;
  for (const { g, p } of geos) {
    const P = g.attributes.position, N = g.attributes.normal;
    base.setHex(p.hex);
    for (let i = 0; i < P.count; i++) {
      const ny = N.getY(i);
      const snow = p.snow ? sstep(0.42, 0.85, ny) * p.snow * (0.85 + r() * 0.15) : 0;
      c.copy(base).lerp(SNOW, snow);
      pos[(o + i) * 3] = P.getX(i); pos[(o + i) * 3 + 1] = P.getY(i); pos[(o + i) * 3 + 2] = P.getZ(i);
      nor[(o + i) * 3] = N.getX(i); nor[(o + i) * 3 + 1] = N.getY(i); nor[(o + i) * 3 + 2] = N.getZ(i);
      col[(o + i) * 3] = c.r; col[(o + i) * 3 + 1] = c.g; col[(o + i) * 3 + 2] = c.b;
    }
    o += P.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// ель: ствол + 5–7 неровных ярусов с разной шириной
function spruce(r) {
  const parts = [];
  const trunkH = 1.2 + r() * 0.4;
  const trunk = new THREE.CylinderGeometry(0.1, 0.2, trunkH * 1.1, 6);
  trunk.translate(0, trunkH * 0.5, 0);
  parts.push({ geo: trunk, hex: 0x3b2c20, snow: 0 });
  const tiers = 5 + Math.floor(r() * 3);
  const R = 1.5 + r() * 0.6;
  const step = 0.72 + r() * 0.1;
  for (let k = 0; k < tiers; k++) {
    const f = k / tiers;
    const rad = R * (1 - f * 0.82) * (0.9 + r() * 0.2);
    const h = (1.9 - f * 0.6) * (0.9 + r() * 0.2);
    const y0 = trunkH * 0.6 + k * step;
    const cone = new THREE.ConeGeometry(rad, h, 8 + Math.floor(r() * 3), 1, false);
    // нижний край рваный: ветки не выровнены по кругу
    const pos = cone.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) < -h / 2 + 1e-3) {
        pos.setX(i, pos.getX(i) * (0.82 + r() * 0.3));
        pos.setZ(i, pos.getZ(i) * (0.82 + r() * 0.3));
        pos.setY(i, pos.getY(i) + (r() - 0.5) * 0.12);
      }
    }
    cone.computeVertexNormals();
    cone.translate(0, y0 + h / 2, 0);
    parts.push({ geo: cone, hex: 0x1f3322, snow: 0.95 });
  }
  return bake(parts, r);
}

// сосна: высокий голый ствол, крона только вверху из нескольких «комков»
function pine(r) {
  const parts = [];
  const H = 6 + r() * 2.2;
  const trunk = new THREE.CylinderGeometry(0.06, 0.16, H, 6);
  trunk.translate(0, H / 2, 0);
  parts.push({ geo: trunk, hex: 0x6b4a33, snow: 0 });
  const blobs = 4 + Math.floor(r() * 3);
  for (let i = 0; i < blobs; i++) {
    const rad = 0.8 + r() * 0.6;
    const ico = ragged(new THREE.IcosahedronGeometry(rad, 1), 0.25, r);
    ico.scale(1, 0.62, 1);
    ico.translate((r() - 0.5) * 1.3, H * 0.66 + (i / blobs) * H * 0.3 + r() * 0.4, (r() - 0.5) * 1.3);
    parts.push({ geo: ico, hex: 0x34452a, snow: 0.85 });
  }
  return bake(parts, r);
}

// голое дерево: ствол и несколько ветвей вверх, без кроны (снег на верхних гранях)
function bare(r) {
  const parts = [];
  const H = 4 + r() * 2.5;
  const trunk = new THREE.CylinderGeometry(0.05, 0.2, H, 6);
  trunk.translate(0, H / 2, 0);
  parts.push({ geo: trunk, hex: 0x3f3731, snow: 0.2 });
  const up = new THREE.Vector3(0, 1, 0);
  const n = 5 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const L = 0.8 + r() * 1.4;
    const br = new THREE.CylinderGeometry(0.025, 0.08, L, 4);
    br.translate(0, L / 2, 0);
    const theta = 0.5 + r() * 0.8;      // от вертикали
    const phi = r() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi));
    const m = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    m.setPosition(0, H * (0.4 + 0.55 * (i / n)), 0);
    br.applyMatrix4(m);
    parts.push({ geo: br, hex: 0x3f3731, snow: 0.9 });
  }
  return bake(parts, r);
}

// берёза: светлый ствол и светло-зелёная рыхлая крона из нескольких групп
function birch(r) {
  const parts = [];
  const H = 3.2 + r() * 1.2;
  const trunk = new THREE.CylinderGeometry(0.06, 0.11, H, 6);
  trunk.translate(0, H / 2, 0);
  parts.push({ geo: trunk, hex: 0xd9d4c6, snow: 0 });
  const clusters = 4 + Math.floor(r() * 3);
  for (let i = 0; i < clusters; i++) {
    const rad = 0.5 + r() * 0.35;
    const ico = ragged(new THREE.IcosahedronGeometry(rad, 1), 0.35, r);
    ico.translate((r() - 0.5) * 1.1, H * 0.7 + r() * H * 0.45, (r() - 0.5) * 1.1);
    parts.push({ geo: ico, hex: 0x6f7f3a, snow: 0.7 });
  }
  return bake(parts, r);
}

// Варианты: каждый тип несколько раз, с разным семенем. kind задаёт вероятность выбора.
export function buildTreeVariants() {
  const list = [];
  const make = (kind, fn, seeds, weight) => {
    for (const s of seeds) list.push({ kind, geo: fn(rng(s)), weight: weight / seeds.length });
  };
  make('spruce', spruce, [11, 23, 37, 41], 0.55);
  make('pine', pine, [53, 67], 0.2);
  make('bare', bare, [79, 83], 0.1);
  make('birch', birch, [97, 101], 0.15);
  return list;
}
