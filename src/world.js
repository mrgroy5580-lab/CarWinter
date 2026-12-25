// ============================================================================
// Мир: лунное небо, снежный рельеф, лес, посёлок, серпантин с отбойниками.
// ============================================================================

import * as THREE from 'three';
import { WORLD } from './config.js';
import { RIVER } from './network.js';
import { Road, LAKE } from './road.js';
import { fbm, hash2, clamp, smoothstep, lerp } from './utils.js';
import { buildTreeVariants } from './trees.js';
import { Obstacles } from './obstacles.js';
import { buildBridge, buildPowerLine } from './details.js';
import { placeVillage } from './props.js';

const SNOW = 0xdde7f2;
const SNOW_DIM = 0xb9c7da;
// Проезжая часть: укатанный тёмный асфальт под тонким снегом. Контраст со снегом
// обочин — главный ориентир в темноте (раньше полотно было того же цвета).
const ASPHALT = 0x3b444f;
const MARK_COLOR = 0xe4e8ee;
const ASPHALT_C = new THREE.Color(ASPHALT);

export class World {
  constructor(scene, snow) {
    this.scene = scene;
    this.snow = snow;            // SnowMaterials — детальный снег
    this.road = new Road();
    // старт — просёлок у трассы, лицом к посёлку
    this.spawnIndex = this.road.segs.find((s) => s.id === 'village_road').start + 2;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.groundMat = snow.make({ uvScale: 0.016 });
    this.ribbonMat = snow.make({ uvScale: 0.16, uvAlong: true });

    this.obstacles = new Obstacles(12);   // стволы деревьев: столкновения с машиной
    this._sky();
    this._terrain();
    this._lake();
    this._river();
    this._roadRibbon();
    this._roadMarkings();
    this._delineators();
    this._mountains();
    this._trees();
    this._village();
    this._details();
    this._guardrails();
  }

  // ---------------------------------------------------------------- озеро
  // Тёмный лёд поверх плоского уровня lakeLevel (сам рельеф уже плоский там).
  _lake() {
    const seg = 96;
    const L = this.road.lakeLevel + 0.03;
    const pos = [LAKE.x, L, LAKE.z];
    const idx = [];
    for (let k = 0; k <= seg; k++) {
      const th = (k / seg) * Math.PI * 2;
      const R = this.road.lakeR(th) * 1.15; // контур 50% веса (см. Road._lakeWeight)
      pos.push(LAKE.x + Math.cos(th) * R, L, LAKE.z + Math.sin(th) * R);
      if (k < seg) idx.push(0, k + 1, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: 0x3d5670, roughness: 0.1, metalness: 0.15,
      side: THREE.DoubleSide, transparent: true, opacity: 0.92,
    }));
    m.receiveShadow = true;
    this.group.add(m);
  }

  // ---------------------------------------------------------------- река
  // Лёд реки поперёк трассы + каменная арка моста и парапеты.
  _river() {
    const road = this.road;
    const L = road.riverBed + 0.04;
    const hw = RIVER.halfW;
    const pos = [];
    const P = RIVER.pts;
    for (let k = 0; k < P.length - 1; k++) {
      const [ax, az] = P[k], [bx, bz] = P[k + 1];
      const ex = bx - ax, ez = bz - az;
      const len = Math.hypot(ex, ez) || 1;
      const px = (-ez / len) * hw, pz = (ex / len) * hw;
      pos.push(
        ax + px, L, az + pz, ax - px, L, az - pz, bx - px, L, bz - pz,
        ax + px, L, az + pz, bx - px, L, bz - pz, bx + px, L, bz + pz,
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const ice = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: 0x3d5670, roughness: 0.1, metalness: 0.15,
      side: THREE.DoubleSide, transparent: true, opacity: 0.92,
    }));
    this.group.add(ice);

    // мост: арки в вертикальных плоскостях вдоль трассы, парапеты по краям настила
    const rx = road.riverXing;
    const i = rx.i;
    const tx = road.tanX[i], tz = road.tanZ[i];
    const cx = road.x[i], cz = road.z[i], cy = rx.deck;
    const theta = Math.atan2(-tz, tx);            // локальная X → вдоль трассы
    const perp = [-tz, tx];
    const stone = new THREE.MeshStandardMaterial({ color: 0x8c9196, roughness: 0.92, metalness: 0 });
    const R = 24;
    for (const s of [-1, 1]) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(R, 0.9, 8, 48, Math.PI), stone);
      rib.position.set(cx + perp[0] * s * 7.2, cy, cz + perp[1] * s * 7.2);
      rib.rotation.y = theta;
      rib.castShadow = true;
      this.group.add(rib);
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(2 * R + 4, 1.1, 0.6), stone);
      parapet.position.set(cx + perp[0] * s * 7.3, cy + 0.55, cz + perp[1] * s * 7.3);
      parapet.rotation.y = theta;
      parapet.castShadow = true;
      this.group.add(parapet);
    }
  }

  // ---------------------------------------------------------------- небо
  _sky() {
    const geo = new THREE.SphereGeometry(2400, 32, 20);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(0x04060c) },
        horizon: { value: new THREE.Color(0x18233a) },
        glow: { value: new THREE.Color(0x2a3550) },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 top, horizon, glow;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        void main() {
          float y = vDir.y;
          vec3 col = mix(horizon, top, smoothstep(0.0, 0.45, y));
          col += glow * smoothstep(0.25, -0.05, abs(y - 0.06)) * 0.5;
          // редкие звёзды
          vec2 sp = vec2(atan(vDir.z, vDir.x) * 40.0, vDir.y * 60.0);
          float st = hash(floor(sp));
          if (st > 0.997 && y > 0.18) col += vec3(0.8, 0.85, 1.0) * (st - 0.997) * 220.0 * smoothstep(0.18, 0.4, y);
          // лунное гало
          vec3 moonDir = normalize(vec3(-0.5, 0.55, -0.4));
          float md = max(dot(vDir, moonDir), 0.0);
          col += vec3(0.75, 0.82, 0.95) * pow(md, 60.0) * 1.4;
          col += vec3(0.35, 0.42, 0.58) * pow(md, 6.0) * 0.16;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.scene.add(this.sky);

    this.scene.fog = new THREE.FogExp2(0x0d1420, WORLD.fogDensity);
  }

  // ---------------------------------------------------------------- рельеф
  _terrain() {
    const EXT = 900;      // половина территории, м
    const SEG = 460;      // клеток (плотнее — читаются сугробы)
    const geo = new THREE.PlaneGeometry(EXT * 2, EXT * 2, SEG, SEG);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const aRoad = new Float32Array(pos.count);   // вне дороги → 0 (суровый снег)
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      // высота строго из Road.heightAt — совпадает с лентой дороги и физикой;
      // мелкая детализация сугробов живёт в шейдере снега (normal/MR-карты)
      pos.setY(i, this.road.heightAt(x, z));
      const v = fbm(x * 0.05, z * 0.05, 2) * 0.5 + 0.5;
      const tint = 0.92 + v * 0.10;
      c.setHex(SNOW).multiplyScalar(tint);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      aRoad[i] = 0;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aRoad', new THREE.BufferAttribute(aRoad, 1));
    geo.computeVertexNormals();
    this.terrain = new THREE.Mesh(geo, this.groundMat);
    this.terrain.receiveShadow = true;
    this.terrain.castShadow = false;
    this.group.add(this.terrain);
  }

  // ---------------------------------------------------------------- лента дороги
  _roadRibbon() {
    const N = this.road.total;   // кольцо и открытые сегменты
    // поперечные смещения: мельче у центра (колеи), грубее к краю
    const M = 55;
    const lateral = [
      -M, -30, -18, -11, -7, -4.4, -3.1, -2.2, -1.5, -1.05, -0.72, -0.4, 0,
      0.4, 0.72, 1.05, 1.5, 2.2, 3.1, 4.4, 7, 11, 18, 30, M,
    ];
    const cols = lateral.length;
    const verts = new Float32Array(N * cols * 3);
    const colors = new Float32Array(N * cols * 3);
    const aRoad = new Float32Array(N * cols);
    const idx = [];
    const c = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const cx = this.road.x[i], cz = this.road.z[i], ch = this.road.h[i];
      for (let j = 0; j < cols; j++) {
        const d = lateral[j];
        const x = cx + nx * d, z = cz + nz * d;
        const y = this.road.heightAt(x, z) + 0.03;
        const k = (i * cols + j) * 3;
        verts[k] = x; verts[k + 1] = y; verts[k + 2] = z;
        // расцветка: колея темнее/синее, между колеями чуть темнее, обочина белее
        const ad = Math.abs(d);
        const inRut = Math.exp(-((ad - WORLD.rutOffset) ** 2) / 0.045);
        const onRoad = 1 - smoothstep(WORLD.roadHalfWidth - 0.3, WORLD.roadHalfWidth + 1.0, ad);
        let shade = 1;
        c.setHex(SNOW).lerp(ASPHALT_C, onRoad);          // проезжая — тёмный асфальт
        shade = lerp(1.0, 0.9, inRut * 0.6 + onRoad * 0.2);  // колея темнее
        if (hash2(i * 0.37, j * 1.7) > 0.985) shade *= 0.9; // крапины
        c.multiplyScalar(shade);
        colors[k] = c.r; colors[k + 1] = c.g; colors[k + 2] = c.b;
        // маска «укатанная колея» для глянца/отражения света в шейдере
        aRoad[i * cols + j] = Math.max(inRut, onRoad * 0.35);
      }
    }
    for (let i = 0; i < N; i++) {
      const i2 = this.road.next(i);
      if (i2 === i) continue;      // конец открытого сегмента — без шва
      for (let j = 0; j < cols - 1; j++) {
        const a = i * cols + j, b = i * cols + j + 1;
        const cc = i2 * cols + j, dd = i2 * cols + j + 1;
        idx.push(a, cc, b, b, cc, dd);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aRoad', new THREE.BufferAttribute(aRoad, 1));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = this.ribbonMat;
    this.ribbon = new THREE.Mesh(geo, mat);
    this.ribbon.receiveShadow = true;
    this.group.add(this.ribbon);
  }

  // ---------------------------------------------------------------- горы-декорация
  _mountains() {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1a2536, roughness: 1, flatShading: true,
    });
    const matSnow = new THREE.MeshStandardMaterial({
      color: 0x33415a, roughness: 1, flatShading: true,
    });
    const R = 1250;
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * Math.PI * 2 + hash2(i, 3) * 0.16;
      const rr = R + hash2(i, 7) * 550;
      const h = 190 + hash2(i, 11) * 330;
      const w = 260 + hash2(i, 13) * 420;
      const geo = new THREE.ConeGeometry(w, h, 6 + Math.floor(hash2(i, 17) * 3), 1);
      const m = new THREE.Mesh(geo, hash2(i, 19) > 0.4 ? mat : matSnow);
      m.position.set(Math.cos(a) * rr, h * 0.36 - 60, Math.sin(a) * rr);
      m.rotation.y = hash2(i, 23) * Math.PI;
      group.add(m);
    }
    this.group.add(group);
    this.mountains = group;
  }

  // ---------------------------------------------------------------- лес
  _trees() {
    // несколько типов и вариантов (ели, сосны, голые стволы, берёзы) — см. trees.js
    const variants = buildTreeVariants();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.95, flatShading: true,
    });
    const spots = [];
    const target = 3200;          // густой лес: ~4.5 млн треугольников у деревьев
    let attempts = 0;
    while (spots.length < target && attempts < target * 14) {
      attempts++;
      // 30% точек — вдоль трассы (лес), остальные — вдоль кольца
      const hw = this.road.segs.find((s) => s.id === 'highway');
      const onHw = hw && Math.random() < 0.3;
      const t = Math.random();
      const zone = onHw ? 'forest' : this.road.zoneAt(t);
      const dens = zone === 'forest' ? 1 : zone === 'village' ? 0.10 : 0.45;
      if (Math.random() > dens) continue;
      const i = onHw
        ? hw.start + Math.floor(Math.random() * (hw.end - hw.start + 1))
        : Math.floor(t * this.road.n) % this.road.n;
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const side = Math.random() < 0.5 ? -1 : 1;
      const d = side * (WORLD.roadHalfWidth + 5 + Math.pow(Math.random(), 1.1) * 140);
      const jitter = (Math.random() - 0.5) * 8;
      const x = this.road.x[i] + nx * d + this.road.tanX[i] * jitter;
      const z = this.road.z[i] + nz * d + this.road.tanZ[i] * jitter;
      if (Math.abs(d) < WORLD.roadHalfWidth + 3.5) continue;
      if (this.road.lakeAt(x, z) > 0.02) continue; // на льду деревьев нет
      spots.push([x, z]);
    }
    // выбор варианта по весу (детерминированно от координат)
    const total = variants.reduce((s, v) => s + v.weight, 0);
    const buckets = variants.map(() => []);
    spots.forEach(([x, z]) => {
      let u = hash2(x * 1.3, z * 0.7) * total;
      let k = 0;
      while (k < variants.length - 1 && u > variants[k].weight) { u -= variants[k].weight; k++; }
      buckets[k].push([x, z]);
    });
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const col = new THREE.Color();
    this.trees = [];
    variants.forEach((v, vi) => {
      const list = buckets[vi];
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(v.geo, mat, list.length);
      list.forEach(([x, z], i) => {
        const scale = 0.9 + hash2(x, z) * 0.3;
        // ствол — столкновение: радиус у земли по типу, с учётом масштаба
        this.obstacles.add(x, z, v.radius * scale);
        p.set(x, this.road.heightAt(x, z) - 0.15, z);
        q.setFromAxisAngle(up, hash2(x + 5, z - 3) * Math.PI * 2);
        s.set(scale, scale * (0.92 + hash2(x, z * 2) * 0.16), scale);
        m4.compose(p, q, s);
        inst.setMatrixAt(i, m4);
        // лёгкий разброс оттенка: часть деревьев светлее, часть темнее
        const b = 0.82 + hash2(z * 0.9, x + 4) * 0.28;
        col.setRGB(b, b, b);
        inst.setColorAt(i, col);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.instanceColor.needsUpdate = true;
      this.group.add(inst);
      this.trees.push(inst);
    });
  }

  // ---------------------------------------------------------------- посёлок
  _village() {
    const g = new THREE.Group();
    const [vf, vv] = WORLD.zones.village;
    const windowMat = new THREE.MeshBasicMaterial({ color: 0xffc46a });
    const wallMats = [0x4a3a2c, 0x54422f, 0x3e3630, 0x5a4a38].map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })
    );
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 1 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xe9eff7, roughness: 0.95 });

    this.lampGlows = [];
    const glowTex = this._glowTexture();

    // дома и избы — готовые модели (props.js, placeVillage после загрузки)

    // фонари вдоль деревни и на выходе из леса
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.8, metalness: 0.6 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
    const postGeo = new THREE.CylinderGeometry(0.07, 0.1, 5.4, 6);
    const armGeo = new THREE.BoxGeometry(1.1, 0.09, 0.09);
    const bulbGeo = new THREE.SphereGeometry(0.16, 8, 6);
    const lampTs = [];
    for (let k = 0; k <= 9; k++) lampTs.push(lerp(vf, vv, k / 9));
    lampTs.push(0.30, 0.35); // пара фонарей на лесном выезде
    for (const t of lampTs) {
      const i = Math.floor(t * this.road.n) % this.road.n;
      const side = hash2(t * 100, 4) < 0.5 ? -1 : 1;
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const d = side * (WORLD.roadHalfWidth + 1.4);
      const x = this.road.x[i] + nx * d, z = this.road.z[i] + nz * d;
      const y = this.road.heightAt(x, z);
      const lamp = new THREE.Group();
      const post = new THREE.Mesh(postGeo, lampMat);
      post.position.y = 2.7;
      lamp.add(post);
      const arm = new THREE.Mesh(armGeo, lampMat);
      arm.position.set(-side * 0.5, 5.3, 0);
      lamp.add(arm);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(-side * 1.0, 5.18, 0);
      lamp.add(bulb);
      // световое пятно на снегу
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(7, 7),
        new THREE.MeshBasicMaterial({
          map: glowTex, transparent: true, opacity: 0.5,
          blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffc47a,
        })
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(-side * 1.0, 0.06, 0);
      lamp.add(glow);
      // лёгкое гало у лампы
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffd9a0, transparent: true, opacity: 0.65,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      halo.scale.set(2.4, 2.4, 1);
      halo.position.copy(bulb.position);
      lamp.add(halo);
      lamp.position.set(x, y, z);
      lamp.rotation.y = Math.atan2(this.road.tanX[i], this.road.tanZ[i]);
      g.add(lamp);
      this.lampGlows.push({ glow, halo });
    }


    this.group.add(g);
    this.village = g;
    this.villageGroup = g;
  }

  // дома из готовых моделей (после загрузки ассетов)
  placeModels(models) {
    const village = this.road.segs.find((s) => s.id === 'village_road');
    placeVillage(this.road, this.group, models, {
      glowTex: this._glowTexture(),
      lampGlows: this.lampGlows,
      onCount: (k) => console.info('дома:', k),
    }, village);
  }

  // мост через замёрзшую реку, столбы с проводами вдоль деревни
  _details() {
    const [vf, vv] = WORLD.zones.village;
    buildBridge(this.road, this.group);
    buildPowerLine(this.road, this.group, vf + 0.01, vv - 0.01);
  }

  _glowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const grd = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,220,160,0.45)');
    grd.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---------------------------------------------------------------- отбойники
  _guardrails() {
    const [mf, ml] = WORLD.zones.mountain;
    const posts = [];
    const railPts = [];
    const N = this.road.n;
    for (let i = 0; i < N; i++) {
      const t = i / N;
      if (t < mf + 0.02 || t > ml - 0.01) continue;
      const inZone = smoothstep(mf, mf + 0.04, t) * (1 - smoothstep(ml - 0.05, ml - 0.01, t));
      if (inZone < 0.5) continue;
      // внешняя сторона поворота (дальше от центра кольца)
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const outSign = Math.sign(this.road.x[i] * nx + this.road.z[i] * nz) || 1;
      const d = outSign * (this.road.halfW[i] + 1.15);
      const x = this.road.x[i] + nx * d, z = this.road.z[i] + nz * d;
      const y = this.road.heightAt(x, z);
      railPts.push([x, y, z, i]);
      if (i % 6 === 0) posts.push([x, y, z]);
    }
    if (railPts.length < 4) return;
    // лента ленточного отбойника
    const verts = [], idx = [];
    for (let i = 0; i < railPts.length; i++) {
      const [x, y, z, si] = railPts[i];
      verts.push(x, y + 0.42, z, x, y + 0.78, z);
      if (i < railPts.length - 1) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const rail = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: 0x9aa4ad, roughness: 0.6, metalness: 0.7, side: THREE.DoubleSide,
    }));
    this.group.add(rail);

    const postGeo = new THREE.BoxGeometry(0.12, 0.8, 0.12);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x555e66, roughness: 0.8, metalness: 0.5 });
    const inst = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    const m4 = new THREE.Matrix4();
    posts.forEach(([x, y, z], i) => {
      m4.makeTranslation(x, y + 0.35, z);
      inst.setMatrixAt(i, m4);
    });
    inst.instanceMatrix.needsUpdate = true;
    this.group.add(inst);
  }

  // длина дуги вдоль дороги по образцам (м), кэшируется
  _arc() {
    if (this._arcCache) return this._arcCache;
    const road = this.road, N = road.n;
    const arc = new Float32Array(N);
    for (let i = 1; i < N; i++) {
      arc[i] = arc[i - 1] + Math.hypot(road.x[i] - road.x[i - 1], road.z[i] - road.z[i - 1]);
    }
    this._arcCache = arc;
    return arc;
  }

  // ---------------------------------------------------------------- разметка
  // Белые кромки у края проезжей и пунктир по оси. Полоски лежат чуть выше
  // асфальта (polygonOffset), следуют рельефу.
  _roadMarkings() {
    // кольцо и открытые сегменты; кромки — по полуширине сэмпла (трасса шире)
    const road = this.road, N = road.total;
    const arc = this._arc();
    const pos = [];
    const pt = (k, o) => {
      const x = road.x[k] + road.tanZ[k] * o, z = road.z[k] - road.tanX[k] * o;
      return [x, road.heightAt(x, z) + 0.045, z];
    };
    // offOf(i) — смещение линии у сэмпла i
    const strip = (offOf, w, on) => {
      for (let i = 0; i < N; i++) {
        const j = road.next(i);
        if (j === i || !on(i)) continue;
        // шов замкнутого кольца не соединяем
        if (Math.hypot(road.x[j] - road.x[i], road.z[j] - road.z[i]) > 20) continue;
        const oi = offOf(i), oj = offOf(j);
        const a = pt(i, oi - w), b = pt(i, oi + w), c = pt(j, oj + w), d = pt(j, oj - w);
        pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    };
    strip((i) => -(road.halfW[i] - 0.22), 0.09, () => true);
    strip((i) => road.halfW[i] - 0.22, 0.09, () => true);
    // осевой пунктир: штрих 3 м, пробел 6 м (только кольцо, у трассы — сплошной не рисуем)
    strip(() => 0, 0.07, (i) => i < road.n && arc[i] % 9 < 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: MARK_COLOR, roughness: 0.5, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    this.markings = new THREE.Mesh(geo, mat);
    this.markings.receiveShadow = true;
    this.group.add(this.markings);
  }

  // ---------------------------------------------------------------- столбики
  // Сигнальные столбики с катафотами по обеим обочинам — видны фарам издалека
  // и показывают направление дороги.
  _delineators() {
    const road = this.road, N = road.n;
    const arc = this._arc();
    const hw = WORLD.roadHalfWidth;
    const places = [];
    let next = 0;
    for (let i = 0; i < N; i++) {
      if (arc[i] < next) continue;
      next += 28;
      for (const side of [-1, 1]) places.push({ i, side });
    }
    const postGeo = new THREE.BoxGeometry(0.08, 0.9, 0.08);
    postGeo.translate(0, 0.45, 0);
    const capGeo = new THREE.BoxGeometry(0.12, 0.16, 0.035);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.7, metalness: 0.2 });
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xf2f5ff, roughness: 0.25, metalness: 0.1,
      emissive: 0x6f8fb0, emissiveIntensity: 0.55,
    });
    const posts = new THREE.InstancedMesh(postGeo, postMat, places.length);
    const caps = new THREE.InstancedMesh(capGeo, capMat, places.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    places.forEach(({ i, side }, k) => {
      const nx = road.tanZ[i], nz = -road.tanX[i];
      const d = side * (hw + 0.9);
      const x = road.x[i] + nx * d, z = road.z[i] + nz * d;
      const y = road.heightAt(x, z);
      p.set(x, y, z);
      m.compose(p, q.identity(), s);
      posts.setMatrixAt(k, m);
      // катафот смотрит на проезжую: направление к оси дороги
      const yaw = Math.atan2(-nx * side, -nz * side);
      q.setFromEuler(new THREE.Euler(0, yaw, 0));
      p.set(x - nx * side * 0.03, y + 0.84, z - nz * side * 0.03);
      m.compose(p, q, s);
      caps.setMatrixAt(k, m);
    });
    posts.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    this.group.add(posts, caps);
  }

  // ---------------------------------------------------------------- знаки
  // Настоящие дорожные знаки из RoadSign.gltf (SignLibrary). Лицо — к дороге.
  placeSigns(lib) {
    if (!lib) return;
    const wanted = [
      ['Stop', 0.10], ['SL60', 0.27], ['Give_way_thai', 0.42],
      ['Turn_left', 0.58], ['SL40', 0.74], ['Roundabout', 0.89],
    ];
    let k = 0;
    const names = new Set(lib.names());
    for (const [name, t] of wanted) {
      if (!names.has(name)) continue;
      const i = Math.floor(t * this.road.n) % this.road.n;
      const side = (k++ % 2 === 0) ? -1 : 1;
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const d = side * (WORLD.roadHalfWidth + 1.4);
      const x = this.road.x[i] + nx * d, z = this.road.z[i] + nz * d;
      const sign = lib.create(name, {
        height: 2.3,
        // лицо знака смотрит на проезжую часть: обратно к оси дороги
        faceTo: { x: -side * nx, z: -side * nz },
      });
      if (!sign) continue;
      sign.position.set(x, this.road.heightAt(x, z), z);
      sign.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.group.add(sign);
    }
  }

  // ---------------------------------------------------------------- валуны
  // Прототип из snow_and_rocks_material.glb: нормируем размер и разбрасываем
  // по обочинам/целине (часть — наполовину в снегу).
  placeRocks(parts, count = 46) {
    if (!parts || !parts.length) return;
    const proto = new THREE.Group();
    for (const p of parts) proto.add(p);
    proto.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(proto);
    const size = box.getSize(new THREE.Vector3());
    const norm = 1.3 / (Math.max(size.x, size.y, size.z) || 1);
    proto.scale.setScalar(norm);
    proto.position.set(-(box.min.x + box.max.x) / 2 * norm, -box.min.y * norm, -(box.min.z + box.max.z) / 2 * norm);
    for (let k = 0; k < count; k++) {
      const t = hash2(k * 1.91, 31);
      const i = Math.floor(t * this.road.n) % this.road.n;
      const side = hash2(k * 3.7, 11) < 0.5 ? -1 : 1;
      const off = WORLD.roadHalfWidth + 2.5 + hash2(k * 5.3, 17) * 26;
      const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
      const x = this.road.x[i] + nx * side * off, z = this.road.z[i] + nz * side * off;
      const s = 0.45 + hash2(k * 2.3, 5) * 1.3;
      const r = new THREE.Group();
      r.add(proto.clone(true));
      r.scale.setScalar(s);
      r.rotation.y = hash2(k * 7.1, 3) * Math.PI * 2;
      r.position.set(x, this.road.heightAt(x, z) - 0.25 * s, z);
      r.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      this.group.add(r);
    }
  }

  // ---------------------------------------------------------------- апдейт
  update(dt, time) {
    // мягкое мерцание фонарей
    for (let i = 0; i < this.lampGlows.length; i++) {
      const { glow, halo } = this.lampGlows[i];
      const f = 0.9 + 0.1 * Math.sin(time * 13 + i * 2.7) * Math.sin(time * 0.7 + i);
      glow.material.opacity = 0.5 * f;
      halo.material.opacity = 0.65 * f;
    }
  }
}
