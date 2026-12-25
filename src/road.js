// ============================================================================
// Дорога: кольцевой сплайн через три зоны (лес → посёлок → серпантин),
// функция высоты земли и классификация поверхности под колесом.
// Высота и поверхность используются и мешем, и физикой — одна правда.
// ============================================================================

import { WORLD, SURF } from './config.js';
import { fbm, clamp, smoothstep, hash2, lerp } from './utils.js';

// Мост: дорога поднимается на RIVER_LIFT над рельефом на участке BRIDGE_T
// (лесной участок), под ним — замёрзшая река поперёк дороги.
export const RIVER_DEPTH = 2.9;   // глубина русла ниже оси дороги, м
const BRIDGE_LIFT = 2.6;          // подъём полотна над основным профилем, м
const BRIDGE_T = 0.195;           // начало плоского участка моста (доля кольца)
const BRIDGE_LEN = 12;            // длина плоского участка, сэмплов
const RAMP = 14;                  // длина въезда/съезда, сэмплов
// Озеро и холм внутри кольца (фаза 0 карты «Заречье»). Озеро — плоский лёд
// на уровне lakeLevel, края плавно поднимаются к рельефу.
export const LAKE = { x: -12, z: -33, R: 68 };
const HILL = { x: -86, z: 50, r: 34, h: 16 };

export class Road {
  constructor() {
    const N = WORLD.samples;
    this.n = N;
    this.x = new Float32Array(N);
    this.z = new Float32Array(N);
    this.h = new Float32Array(N);      // высота оси дороги
    this.halfW = new Float32Array(N);  // половина ширины
    this.tanX = new Float32Array(N);
    this.tanZ = new Float32Array(N);
    this.elev = new Float32Array(N);   // профиль высоты (без рельефа)
    this.riverMask = new Float32Array(N); // 1 — под мостом (русло), к краям гаснет
    this.bridge = null;                // {i0, i1, c} — индексы плоского участка
    // сегменты сети: каждый сэмпл знает свой сегмент (начало, конец, замкнутость).
    // Сейчас — одно кольцо; дальше сюда ляжут трасса, съезды, просёлки.
    this.segStart = new Int32Array(N);
    this.segEnd = new Int32Array(N);
    this.segClosed = new Uint8Array(N);
    this.segStart.fill(0);
    this.segEnd.fill(N - 1);
    this.segClosed.fill(1);

    this._build();
    this._buildGrid();
    this.lakeLevel = this._computeLakeLevel();
  }

  // ---- геометрия кольца -----------------------------------------------------
  _build() {
    const N = WORLD.samples;
    for (let i = 0; i < N; i++) {
      const t = i / N;
      const a = t * Math.PI * 2;
      // радиус с гармониками: лес извилистее, серпантин петляет
      let r = WORLD.loopRadius;
      r += 55 * Math.sin(a * 2 + 0.7);
      r += 34 * Math.sin(a * 3 - 1.2);
      r += 20 * Math.sin(a * 5 + 2.4);
      r += 12 * Math.sin(a * 7 + 0.2);
      // в лесу теснее
      const zone = this.zoneAt(t);
      if (zone === 'forest') r -= 26;
      if (zone === 'mountain') r += 40;

      this.x[i] = Math.cos(a) * r;
      this.z[i] = Math.sin(a) * r;

      // профиль высоты: лес — волнами, деревня — ровно, горы — подъём/спуск
      const [vf, vv] = WORLD.zones.village;
      const [mf, ml] = WORLD.zones.mountain;
      let e = 0;
      e += 3.0 * Math.sin(a * 3 + 1.0) * (zone === 'forest' ? 1 : 0.35);
      // подъём в горную зону и спуск после неё
      const climb = smoothstep(mf, mf + 0.10, t) * (1 - smoothstep(ml - 0.02, ml, t));
      e += 46 * climb;
      e += 6 * Math.sin(a * 6) * (zone === 'mountain' ? 1 : 0.2);
      // деревня в низине
      e -= 4 * smoothstep(vf, vf + 0.05, t) * (1 - smoothstep(vv - 0.05, vv, t));
      this.elev[i] = e;
      this.h[i] = e;
      // ширина: лес узко, деревня чуть шире, серпантин узко-опасно
      this.halfW[i] =
        zone === 'forest' ? 2.7 :
        zone === 'village' ? 3.4 : 2.6;
    }
    // сглаживание высоты по кольцу (без ступенек на стыке зон)
    for (let pass = 0; pass < 40; pass++) {
      const prev = this.h.slice();
      for (let i = 0; i < N; i++) {
        const a = prev[this._prev(i)], b = prev[i], c = prev[this._next(i)];
        this.h[i] = a * 0.25 + b * 0.5 + c * 0.25;
      }
    }
    // мост: подъём полотна (после сглаживания, чтобы не размазался) и маска реки
    const b0 = Math.round(BRIDGE_T * N), b1 = b0 + BRIDGE_LEN;
    this.bridge = { i0: b0, i1: b1 % N, c: (b0 + BRIDGE_LEN / 2) % N };
    for (let i = 0; i < N; i++) {
      const dist = ringDist(i, b0, b1, N);
      const env = 1 - smoothstep(0, RAMP, dist);
      this.h[i] += BRIDGE_LIFT * env;
      this.riverMask[i] = 1 - smoothstep(0.5, 3.5, dist);
    }
    // касательные
    for (let i = 0; i < N; i++) {
      const j = this._next(i);
      let dx = this.x[j] - this.x[i], dz = this.z[j] - this.z[i];
      const len = Math.hypot(dx, dz) || 1;
      this.tanX[i] = dx / len;
      this.tanZ[i] = dz / len;
    }
  }

  // соседи внутри своего сегмента (у конца открытого сегмента — сам сэмпл)
  _next(i) {
    if (i < this.segEnd[i]) return i + 1;
    return this.segClosed[i] ? this.segStart[i] : i;
  }
  _prev(i) {
    if (i > this.segStart[i]) return i - 1;
    return this.segClosed[i] ? this.segEnd[i] : i;
  }

  zoneAt(t) {
    const { forest, village, mountain } = WORLD.zones;
    if (t >= forest[0] && t < forest[1]) return 'forest';
    if (t >= village[0] && t < village[1]) return 'village';
    return 'mountain';
  }

  // ---- пространственный хэш для ближайшего сэмпла ---------------------------
  _buildGrid() {
    this.cell = 16;
    this.grid = new Map();
    for (let i = 0; i < this.n; i++) {
      const key = this._key(this.x[i], this.z[i]);
      let arr = this.grid.get(key);
      if (!arr) this.grid.set(key, (arr = []));
      arr.push(i);
    }
  }
  _key(x, z) {
    return `${Math.floor(x / this.cell)}:${Math.floor(z / this.cell)}`;
  }
  // Ближайший элемент сплайна: точка + проекция на сегмент (i → i+1).
  // Возвращает непрерывные {i, frac, t, d, dist} — высота интерполируется,
  // чтобы не было «ступенек» между сэмплами.
  nearest(x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = Infinity, bi = -1;
    for (let radius = 0; radius <= 5 && bi < 0; radius++) {
      for (let gx = cx - radius; gx <= cx + radius; gx++) {
        for (let gz = cz - radius; gz <= cz + radius; gz++) {
          if (radius > 0 && Math.max(Math.abs(gx - cx), Math.abs(gz - cz)) !== radius) continue;
          const arr = this.grid.get(`${gx}:${gz}`);
          if (!arr) continue;
          for (const i of arr) {
            const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
            if (d < best) { best = d; bi = i; }
          }
        }
      }
    }
    if (bi < 0) {
      // далеко от дороги (дальше сетки поиска): полный перебор сэмплов.
      // Раньше здесь брали грубую сетку и боковое смещение без проекции —
      // точка в сотнях метров от дороги получала «близкий» d и ложную высоту.
      // (точно: окно по индексам давало ошибки там, где кольцо проходит дважды)
      let bd = Infinity;
      for (let k = 0; k < this.n; k++) {
        const d2 = (this.x[k] - x) ** 2 + (this.z[k] - z) ** 2;
        if (d2 < bd) { bd = d2; bi = k; }
      }
    }
    // проекция на два соседних сегмента
    const n = this.n;
    let bestSeg = { dist2: Infinity, i: bi, frac: 0 };
    for (const segI of [this._prev(bi), bi]) {
      const j = this._next(segI);
      const ax = this.x[segI], az = this.z[segI];
      const bx = this.x[j], bz = this.z[j];
      const ex = bx - ax, ez = bz - az;
      const len2 = ex * ex + ez * ez || 1;
      let s = ((x - ax) * ex + (z - az) * ez) / len2;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      const px = ax + ex * s, pz = az + ez * s;
      const dist2 = (x - px) ** 2 + (z - pz) ** 2;
      if (dist2 < bestSeg.dist2) bestSeg = { dist2, i: segI, frac: s };
    }
    const i = bestSeg.i;
    const j = this._next(i);
    // боковое смещение относительно проекции (нормаль вправо от движения)
    const nx = this.tanZ[i], nz = -this.tanX[i];
    const px = this.x[i] + (this.x[j] - this.x[i]) * bestSeg.frac;
    const pz = this.z[i] + (this.z[j] - this.z[i]) * bestSeg.frac;
    const d = (x - px) * nx + (z - pz) * nz;
    const tGlobal = (i + bestSeg.frac) / n;
    return {
      i, frac: bestSeg.frac, t: tGlobal, d,
      side: Math.sign(d) || 1, dist: Math.sqrt(bestSeg.dist2),
      hLerp: lerp(this.h[i], this.h[j], bestSeg.frac),
      halfLerp: lerp(this.halfW[i], this.halfW[j], bestSeg.frac),
    };
  }

  // ---- сугробы: гряды по ветру + мелкая рябь (0..~0.9 м) -----------------------
  _drift(x, z) {
    // гряды вытянуты под углом (ветер): сдвиг координат даёт асимметрию
    const w = fbm(x * 0.04 + z * 0.015, z * 0.04 - x * 0.015, 3);     // -1..1
    const ridge = smoothstep(0.0, 0.42, w);                              // только гряды
    const body = ridge * ridge * 0.75;
    // рябь наката и мелкие заносы возле гряд
    const rip = fbm(x * 0.21, z * 0.21, 2) * 0.09 * ridge;
    // небольшие отдельные холмики заносов
    const hump = smoothstep(0.35, 0.8, fbm(x * 0.09 + 3.1, z * 0.09 - 1.7, 2)) * 0.25;
    return body + rip + hump;
  }

  // ---- высота земли ---------------------------------------------------------
  // Одна функция для меша и для рейкастов колёс.
  // итоговая высота: базовый рельеф + озеро (плоский лёд) + холм
  heightAt(x, z) {
    const near = this.nearest(x, z);
    let hh = this._baseHeight(x, z, near);
    const d = Math.abs(near.d);
    const half = near.halfLerp;
    // холм первым, озеро поверх: лёд остаётся ровным
    const hillW = smoothstep(half + 15, half + 40, d);
    if (hillW > 0) {
      const dx = x - HILL.x, dz = z - HILL.z;
      hh += hillW * HILL.h * Math.exp(-(dx * dx + dz * dz) / (2 * HILL.r * HILL.r));
    }
    const roadW = smoothstep(half + 8, half + 22, d);
    const lk = this._lakeWeight(x, z) * roadW;
    if (lk > 0) hh = lerp(hh, this.lakeLevel, lk);
    return hh;
  }

  // радиус озера в направлении угла th (неровный берег)
  lakeR(th) {
    return LAKE.R * (1 + 0.07 * Math.sin(3 * th + 1.1) + 0.05 * Math.sin(5 * th + 2.3));
  }

  // 1 — внутри льда, 0 — снаружи, плавно на берегу
  _lakeWeight(x, z) {
    const dx = x - LAKE.x, dz = z - LAKE.z;
    const r2 = dx * dx + dz * dz;
    if (r2 > (LAKE.R * 1.8) ** 2) return 0;
    const rho = Math.sqrt(r2) / this.lakeR(Math.atan2(dz, dx));
    return 1 - smoothstep(0.8, 1.5, rho);
  }

  lakeAt(x, z) {
    return this._lakeWeight(x, z);
  }

  // средняя базовая высота под озером — уровень льда
  _computeLakeLevel() {
    let s = 0, c = 0;
    for (let r = 0; r <= LAKE.R; r += 8) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const x = LAKE.x + Math.cos(a) * r, z = LAKE.z + Math.sin(a) * r;
        s += this._baseHeight(x, z, this.nearest(x, z));
        c++;
      }
    }
    return s / c;
  }

  // базовый рельеф (без озера и холма)
  _baseHeight(x, z, near) {
    const d = Math.abs(near.d);
    const half = near.halfLerp;
    const axisH = near.hLerp;

    // вес «дорожного» рельефа: вдали от дороги он уходит, дальше — своя земля
    const nearW = 1 - smoothstep(40, 160, d);

    // --- деталь коридора (только у дороги) ---
    let detail = 0;
    const micro = fbm(x * 0.16, z * 0.16, 2);
    const roadFade = 1 - smoothstep(half + 4, half + 16, d);
    detail += micro * 0.02 * roadFade;
    if (d < half) {
      const dn = d / half;
      detail += 0.05 * (1 - dn * dn);          // корона
      const rut = Math.min(Math.abs(d - WORLD.rutOffset), Math.abs(d + WORLD.rutOffset));
      detail -= WORLD.rutDepth * Math.exp(-(rut * rut) / (0.055 * 0.055));
    }
    // сугроб-бордюр по краю проезжей
    if (d < half + 2.4) {
      const berm = Math.exp(-((d - half - 0.5) ** 2) / 1.1)
        * (0.06 + 0.06 * hash2(Math.floor(near.t * 900), 7));
      detail += berm * smoothstep(half - 0.4, half + 0.2, d);
    }
    // сугробы и заносы вне дороги: неровные гряды, сильнее в лесу, у дороги
    // плавно сходят на нет (к проезжей их нет совсем)
    const zn = this.zoneAt(near.t);
    const driftW = (zn === 'forest' ? 1 : zn === 'mountain' ? 0.6 : 0.3) * smoothstep(half + 5, half + 20, d);
    if (driftW > 0) detail += driftW * this._drift(x, z);
    // крен обочины в горах
    if (this.zoneAt(near.t) === 'mountain') detail += near.d * 0.02 * nearW;

    // --- дальнее поле: холмы, не зависящие от сплайна ---
    const far = fbm(x * 0.02, z * 0.02, 4);
    const big = 26 * fbm(x * 0.0045, z * 0.0045, 3) + 7 * fbm(x * 0.018, z * 0.018, 2);
    const farH = far * 6 + big * smoothstep(40, 260, d);

    let hh = axisH * nearW + detail + farH * (1 - nearW);
    // русло под мостом: поперёк дороги, за пределами проезжей — лёд ниже оси
    const rv = this.riverMask[near.i] * (1 - smoothstep(40, 70, d)) * smoothstep(half + 0.8, half + 3, d);
    if (rv > 0) hh = lerp(hh, axisH - RIVER_DEPTH, rv);
    return hh;
  }

  // высота оси дороги (для меша ленты)
  axisHeightAt(x, z) {
    const near = this.nearest(x, z);
    return near.hLerp;
  }

  // ---- поверхность под точкой ------------------------------------------------
  // Возвращает {type, mu, roll, name, depth}
  surfaceAt(x, z) {
    const near = this.nearest(x, z);
    const d = Math.abs(near.d);
    const half = near.halfLerp;
    let type;
    if (this._lakeWeight(x, z) > 0.5) type = 'ice';
    else if (this.riverMask[near.i] > 0.5 && d > half + 0.8 && d < 40) type = 'ice';
    else if (d < half - 0.35) {
      // на проезжей: колея / укатанный / лёд лоскутами
      const inRut = Math.abs(Math.abs(d) - WORLD.rutOffset) < 0.22;
      const cell = hash2(Math.floor(near.t * 420), inRut ? 3 : 5);
      const iceCell = hash2(Math.floor(near.t * 140), Math.floor(d * 1.4));
      if (iceCell < 0.14 && !inRut && d > 1.1) type = 'ice';
      else if (inRut) type = 'rut';
      else type = cell < 0.5 ? 'packed' : 'rut';
    } else if (d < half + 1.6) {
      type = 'shoulder';
    } else {
      type = 'deep';
    }
    const s = SURF[type];
    // глубина снега: на целине растёт с удалением
    const depth = type === 'deep'
      ? clamp((d - half - 1.6) * 0.09, 0.1, 1.0) + 0.15 * (fbm(x * 0.05, z * 0.05, 2) * 0.5 + 0.5)
      : type === 'shoulder' ? 0.12 : 0.02;
    return { type, mu: s.mu, roll: s.roll, name: s.name, depth, near };
  }

  // длина кольца (для расстояния/скорости в км/ч — чисто инфо)
  length() {
    let L = 0;
    for (let i = 0; i < this.n; i++) {
      const j = this._next(i);
      L += Math.hypot(this.x[j] - this.x[i], this.z[j] - this.z[i]);
    }
    return L;
  }
}

// расстояние по кольцу от индекса i до отрезка [a, b] (0 внутри)
function ringDist(i, a, b, N) {
  const len = (b - a + N) % N;
  const d1 = (i - a + N) % N;
  if (d1 <= len) return 0;
  return Math.min(d1 - len, N - d1);
}
