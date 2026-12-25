// ============================================================================
// Процедурные заснеженные деревья (ель, сосна, берёза, голое дерево).
// Ель строится как в референсе: ярусы поникших ветвей из «гребенчатой» хвои,
// снег лежит на верхних сторонах веток с разрывами, у основания — снежный
// ободок. Геометрия детерминирована (ГСЧ по семени): каждый запуск одинаков.
// ============================================================================

import * as THREE from 'three';

const SNOW_HEX = 0xf1f6fc;
const _c = new THREE.Color();

// mulberry32: детерминированный ГСЧ
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Накопитель индексированной геометрии с вершинными цветами.
class MeshBuilder {
  constructor() { this.pos = []; this.col = []; this.idx = []; }
  vert(x, y, z, hex, k = 1) {
    _c.set(hex);
    this.pos.push(x, y, z);
    this.col.push(_c.r * k, _c.g * k, _c.b * k);
    return this.pos.length / 3 - 1;
  }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

// Трубка по ломаной (ствол, ветка). radii — радиус в каждой точке пути.
function tube(mb, path, radii, sides, hex, k = 1) {
  const rings = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    // опорный вектор, не параллельный касательной
    let rx = 0, ry = 0, rz = 1;
    if (Math.abs(tz) > 0.9) { rx = 1; rz = 0; }
    let n1x = ty * rz - tz * ry, n1y = tz * rx - tx * rz, n1z = tx * ry - ty * rx;
    const l1 = Math.hypot(n1x, n1y, n1z) || 1; n1x /= l1; n1y /= l1; n1z /= l1;
    const n2x = ty * n1z - tz * n1y, n2y = tz * n1x - tx * n1z, n2z = tx * n1y - ty * n1x;
    const ring = [];
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const cs = Math.cos(ang) * radii[i], sn = Math.sin(ang) * radii[i];
      ring.push(mb.vert(
        path[i][0] + n1x * cs + n2x * sn,
        path[i][1] + n1y * cs + n2y * sn,
        path[i][2] + n1z * cs + n2z * sn,
        hex, k));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const s2 = (s + 1) % sides;
      mb.quad(rings[i][s], rings[i + 1][s], rings[i + 1][s2], rings[i][s2]);
    }
  }
}

// Ветка-«фронд»: хвоя — полоса с зубчатыми краями, поверх неё — снег
// (разрывами, на верхней стороне). Направление: азимут az, наклон tilt
// (вверх +), провис droop (на конце).
function frond(mb, r, o, az, len, tilt, droop, width, rows, hex, snowAmt) {
  const dx = Math.cos(az), dz = Math.sin(az);
  const px = -dz, pz = dx;               // горизонтальный перпендикуляр
  const L = [], C = [], R = [], SL = [], SC = [], SR = [];
  const shade = 0.85 + r() * 0.3;
  for (let k = 0; k <= rows; k++) {
    const s = k / rows;
    const cx = o[0] + dx * len * s, cz = o[2] + dz * len * s;
    const cy = o[1] + tilt * len * s - droop * len * s * s;
    const w = width * (1 - 0.82 * s) * (0.85 + 0.3 * r());
    const jag = k % 2 ? 0.7 : 1.0;      // зубцы «хвоинок»
    const k2 = shade * (0.9 + 0.2 * r());
    L.push(mb.vert(cx + px * w * jag, cy - 0.02 * w, cz + pz * w * jag, hex, k2));
    C.push(mb.vert(cx, cy + 0.06 * w, cz, hex, k2 * 1.08));
    R.push(mb.vert(cx - px * w * jag, cy - 0.02 * w, cz - pz * w * jag, hex, k2 * 0.92));
    // снег: сверху, шире у основания, тоньше к концу
    const sw = w * 0.92;
    SL.push(mb.vert(cx + px * sw, cy + 0.06 * w + 0.03, cz + pz * sw, SNOW_HEX, 1));
    SC.push(mb.vert(cx, cy + 0.2 * w + 0.05, cz, SNOW_HEX, 1));
    SR.push(mb.vert(cx - px * sw, cy + 0.06 * w + 0.03, cz - pz * sw, SNOW_HEX, 1));
  }
  for (let k = 0; k < rows; k++) {
    // хвоя (двусторонняя полоса L–C–R)
    mb.quad(L[k], C[k], C[k + 1], L[k + 1]);
    mb.quad(C[k], R[k], R[k + 1], C[k + 1]);
    // снег с разрывами: часть отрезков пропускаем
    if (r() < snowAmt) {
      mb.quad(SL[k], SC[k], SC[k + 1], SL[k + 1]);
      mb.quad(SC[k], SR[k], SR[k + 1], SC[k + 1]);
    }
  }
}

// Геометрия из IcosahedronGeometry: грани, смотрящие вверх, — в снег.
function blob(mb, cx, cy, cz, rad, sx, sy, sz, hex, snowHex, snowMin, r) {
  const ico = new THREE.IcosahedronGeometry(rad, 1);
  const g = ico.index ? ico.toNonIndexed() : ico;
  const p = g.attributes.position;
  for (let f = 0; f < p.count; f += 3) {
    const ax = p.getX(f), ay = p.getY(f), az = p.getZ(f);
    const bx = p.getX(f + 1), by = p.getY(f + 1), bz = p.getZ(f + 1);
    const qx = p.getX(f + 2), qy = p.getY(f + 2), qz = p.getZ(f + 2);
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = qx - ax, vy = qy - ay, vz = qz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1; ny /= nl;
    const up = ny > snowMin && r() < 0.9;
    const ids = [[ax, ay, az], [bx, by, bz], [qx, qy, qz]].map(([x, y, z]) => mb.vert(
      cx + x * sx, cy + y * sy, cz + z * sz, up ? snowHex : hex, up ? 1 : 0.85 + r() * 0.25));
    mb.idx.push(ids[0], ids[1], ids[2]);
  }
}

// плоский снежный ободок у основания
function snowRing(mb, r, rad, hex) {
  const sides = 10;
  const c = mb.vert(0, 0.03, 0, hex, 1);
  const ring = [];
  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2, k = rad * (0.75 + 0.5 * r());
    ring.push(mb.vert(Math.cos(a) * k, 0.02 + 0.05 * r(), Math.sin(a) * k, hex, 1));
  }
  for (let s = 0; s < sides; s++) mb.idx.push(c, ring[s], ring[(s + 1) % sides]);
}

// ель: ствол, 9–12 ярусов поникших ветвей (нижние длиннее и ниже провисают)
function spruce(r) {
  const mb = new MeshBuilder();
  const H = 9.5 + r() * 2.5;
  const trunk = [];
  const trunkR = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    trunk.push([0.15 * Math.sin(t * 3 + r()), H * t * 0.97, 0]);
    trunkR.push(0.24 * (1 - t) + 0.05 + (i === 0 ? 0.12 : 0));
  }
  tube(mb, trunk, trunkR, 7, 0x4a3426);
  snowRing(mb, r, H * 0.12, SNOW_HEX);
  // конус: нижние ярусы шире, верхние короче; ветви с наклоном вверх у вершины
  const n = 14 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const y = H * (0.14 + 0.82 * t) + (r() - 0.5) * 0.25;
    const len = H * 0.26 * (1 - t * 0.78) * (0.9 + 0.2 * r());
    const count = t > 0.7 ? 5 : 6 + Math.floor(r() * 2);
    const phase = r() * Math.PI * 2;
    for (let b = 0; b < count; b++) {
      const az = phase + (b / count) * Math.PI * 2 + (r() - 0.5) * 0.45;
      frond(mb, r, [0, y, 0], az, len * (0.85 + 0.3 * r()),
        0.05 + t * 0.25, 0.3 * (1 - t) + 0.06, len * 0.5, 3,
        0x1f3a26, 0.85 * (1 - t * 0.4));
    }
  }
  // верхушка: тонкий конус со снегом
  blob(mb, 0, H * 0.95, 0, 0.2, 1, 3, 1, 0x2a4530, SNOW_HEX, 0.1, r);
  return mb.build();
}

// сосна: голый высокий ствол, крона ярусами наверху (ветви вверх)
function pine(r) {
  const mb = new MeshBuilder();
  const H = 12 + r() * 3;
  const trunk = [], trunkR = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    trunk.push([0.3 * Math.sin(t * 2.2), H * t, 0]);
    trunkR.push(0.2 * (1 - t) + 0.06);
  }
  tube(mb, trunk, trunkR, 7, 0x6b4a33);
  const whorls = [0.6, 0.74, 0.87];
  whorls.forEach((t, wi) => {
    const count = 4 + (wi === 0 ? 1 : 0);
    const y = H * t;
    for (let b = 0; b < count; b++) {
      const az = (b / count) * Math.PI * 2 + wi * 0.6 + r() * 0.4;
      frond(mb, r, [0, y, 0], az, H * (0.2 - wi * 0.035), 0.32 - wi * 0.06, 0.1,
        H * 0.04, 3, 0x37502f, 0.7);
    }
  });
  blob(mb, 0, H * 0.98, 0, 0.5, 1, 1.3, 1, 0x3a5232, SNOW_HEX, 0.5, r);
  return mb.build();
}

// берёза: светлый ствол с тёмными отметинами, рыхлые кроны-кластеры
function birch(r) {
  const mb = new MeshBuilder();
  const H = 8 + r() * 2;
  const trunk = [], trunkR = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    trunk.push([0.12 * Math.sin(t * 2.5), H * t, 0]);
    trunkR.push(0.16 * (1 - t) + 0.05);
  }
  tube(mb, trunk, trunkR, 6, 0xd7d2c4);
  const clusters = 6 + Math.floor(r() * 3);
  for (let i = 0; i < clusters; i++) {
    const a = r() * Math.PI * 2, d = 0.4 + r() * 0.9;
    blob(mb, Math.cos(a) * d, H * (0.62 + r() * 0.3), Math.sin(a) * d,
      0.6 + r() * 0.35, 1, 0.8, 1, 0x6f8438, SNOW_HEX, 0.4, r);
  }
  return mb.build();
}

// голое дерево: ствол и 5–8 ветвей вверх, без кроны; снег на верхней стороне
function bare(r) {
  const mb = new MeshBuilder();
  const H = 7 + r() * 3;
  const trunk = [], trunkR = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    trunk.push([0.2 * Math.sin(t * 2.5), H * t, 0]);
    trunkR.push(0.24 * (1 - t) + 0.05);
  }
  tube(mb, trunk, trunkR, 6, 0x3d342d);
  const n = 5 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const y0 = H * (0.45 + 0.5 * (i / n));
    const az = r() * Math.PI * 2;
    const L = 1.2 + r() * 1.6;
    const path = [], rad = [];
    for (let k = 0; k <= 3; k++) {
      const s = k / 3;
      path.push([Math.cos(az) * L * s, y0 + L * (0.5 + 0.4 * s) * s, Math.sin(az) * L * s]);
      rad.push(0.09 * (1 - s) + 0.02);
    }
    tube(mb, path, rad, 5, 0x3d342d);
    // снег сверху ветви: тонкий белый верх
    const snowPath = path.map(([x, y, z]) => [x, y + 0.06, z]);
    tube(mb, snowPath, rad.map((v) => v * 0.6), 4, SNOW_HEX);
  }
  snowRing(mb, r, 0.9, SNOW_HEX);
  return mb.build();
}

// Варианты: несколько семян на каждый тип. radius — радиус ствола у земли (м),
// для столкновений. height — ориентировочная высота (м), для справки.
export function buildTreeVariants() {
  const list = [];
  const make = (kind, fn, seeds, weight, radius) => {
    for (const s of seeds) list.push({ kind, geo: fn(rng(s)), weight: weight / seeds.length, radius });
  };
  make('spruce', spruce, [11, 23, 37, 41], 0.6, 0.26);
  make('pine', pine, [53, 67], 0.2, 0.2);
  make('birch', birch, [97, 101], 0.1, 0.18);
  make('bare', bare, [79, 83], 0.1, 0.18);
  return list;
}
