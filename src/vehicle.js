// ============================================================================
// Машина: кастомная физика (raycast-подвеска, скольжение шин, весовой
// перенос, зимние поверхности, КПП, ABS/стабилизация) + модель 2107.
// ============================================================================

import * as THREE from 'three';
import { createHeadlight, createRoofLight, createTailLight, glowTexture, roundedRectGeometry } from './lighting.js';

// Яркость света: силы подобраны под ACES-тонмап и белый снег. Выше — засветка.
const HEAD_I = 110;      // фары, кд (было 150: пересвет вблизи)
const ROOF_I = 180;      // допсвет на крыше, кд
const CONE_OP = 0.05;    // непрозрачность объёмного конуса фар
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { PHYS } from './config.js';
import { clamp, lerp, smoothstep, damp } from './utils.js';

const DOWN = new THREE.Vector3(0, -1, 0);
// ============================================================
// кривая бокового скольжения: пик у |x|≈1, асимптота ~0.65 (не вырождается)

// кривая бокового скольжения: пик у |x|≈1, асимптота ~0.65 (не вырождается)
function slipCurve(x) {
  const a = Math.abs(x);
  const f = 0.65 * (1 - Math.exp(-3.0 * a)) + 0.35 * (2 * a) / (1 + a * a);
  return Math.sign(x) * f / 0.97;
}
// продольная: пик ~1, асимптота ~0.7 (колесо не «улетает» в свободное вращение)
function longCurve(x) {
  const a = Math.abs(x);
  const f = 0.70 * (1 - Math.exp(-1.6 * a)) + 0.30 * (2 * a) / (1 + a * a);
  return Math.sign(x) * f / 0.93;
}

export class Vehicle {
  constructor(scene, road, colorHex) {
    this.scene = scene;
    this.road = road;
    this.colorHex = colorHex;

    // корпус (CG в центре, низ — на уровне колёс)
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.yaw = 0; this.yawRate = 0;
    this.pitch = 0; this.pitchRate = 0;   // + = нос вверх
    this.roll = 0; this.rollRate = 0;     // + = правый борт вниз

    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, gearUp: false, gearDown: false };
    this.steerAngle = 0;

    this.gear = 0;
    this.inReverse = false;
    this.autoMode = true;
    this.rpm = PHYS.idleRpm;
    this.engineTorque = 0;
    this.shiftTimer = 0;
    this.driveMode = 0;        // 0 ЗП · 1 4WD · 2 4WD+блокировка
    this.lowRange = false;
    this.assistMode = PHYS.defaultAssists;

    this.sink = 0;
    this.stuckHint = false;
    this.hitBarrier = 0;

    this.lightsOn = true;      // ближний по умолчанию — ночная езда
    this.roofOn = false;
    this.wiperMode = 1;
    this.heaterOn = false;

    this.speed = 0;
    this.odometer = 0;

    this.wheels = [];
    this.bodyGroup = new THREE.Group();
    this.bodyGroup.rotation.order = 'YXZ';
    this.scene.add(this.bodyGroup);

    this._prevGearUp = false;
    this._prevGearDown = false;
    this._revHold = 0;
    this._escActive = false;

    this._v = new THREE.Vector3();
    this._attach = new THREE.Vector3();
    this._contact = new THREE.Vector3();
    this._downW = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  // =====================================================================
  // Загрузка модели
  // =====================================================================
  async load() {
    const loader = new FBXLoader();
    const fbx = await loader.loadAsync('/model/2107.fbx');

    // масштаб: длинная горизонтальная ось → 4.30 м вдоль Z
    let box = new THREE.Box3().setFromObject(fbx);
    let size = box.getSize(new THREE.Vector3());
    if (size.x > size.z) fbx.rotation.y = Math.PI / 2;
    fbx.updateMatrixWorld(true);

    // авто-определение переда: kapot/bag, PBamp/ZBamp, оси колёс Wheel_*_P/Z
    if (this._modelFacesBack(fbx)) fbx.rotation.y += Math.PI;
    fbx.updateMatrixWorld(true);

    box = new THREE.Box3().setFromObject(fbx);
    size = box.getSize(new THREE.Vector3());
    const scale = 4.30 / Math.max(size.x, size.z);
    fbx.scale.setScalar(scale);
    fbx.updateMatrixWorld(true);

    // ноль группы = центр масс (0.54 м над землёй), земля модели → local -0.54
    box = new THREE.Box3().setFromObject(fbx);
    const c = box.getCenter(new THREE.Vector3());
    fbx.position.set(-c.x, -box.min.y - 0.54, -c.z);
    fbx.updateMatrixWorld(true);

    // центр корпуса — в центре колёс модели (у неё колёса не симметричны по
    // bbox: перед +1.51, зад −1.03). Тогда ось поворота и пивоты совпадают с мешами.
    {
      const cs = [];
      fbx.traverse((o) => {
        if (o.isMesh && /wheel/i.test(o.name)) cs.push(new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
      });
      if (cs.length === 4) {
        fbx.position.x -= cs.reduce((s, p) => s + p.x, 0) / 4;
        fbx.position.z -= cs.reduce((s, p) => s + p.z, 0) / 4;
        fbx.updateMatrixWorld(true);
      }
    }

    // материалы
    let bodyMat = null;
    const wheelEntries = [];
    fbx.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const conv = mats.map((m) => {
        const nm = (m.name || '').toLowerCase();
        const std = new THREE.MeshStandardMaterial({
          map: m.map || null,
          color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
          roughness: 0.72, metalness: 0.06,
          transparent: !!m.transparent,
          opacity: m.opacity ?? 1,
          side: THREE.DoubleSide,
        });
        std.name = m.name || '';
        if (/cuzov|кузов|basecolor/.test(nm)) {
          std.color = new THREE.Color(this.colorHex);
          std.roughness = 0.42;
          std.metalness = 0.28;
          bodyMat = std;
        } else if (/steclo|steklo|glass|стекл/.test(nm)) {
          // стекло почти прозрачное и неметаллическое: металл без карты окружения
          // отражал свет и закрывал вид белым экраном перед водителем
          std.transparent = true; std.opacity = 0.12;
          std.roughness = 0.15; std.metalness = 0.0;
          std.color = new THREE.Color(0x2a3442);
          std.depthWrite = false;
        } else if (/disk|tyre|tire|wheel|rezina|шин|резин/.test(nm)) {
          std.roughness = 0.95; std.metalness = 0.0;
        } else if (/obshiv|салон|interior/.test(nm)) {
          std.roughness = 1.0; std.metalness = 0;
        } else if (/fari|svet|indicator|povorotniki|stopari/.test(nm)) {
          std.roughness = 0.4; std.metalness = 0.2;
        }
        return std;
      });
      o.material = conv.length === 1 ? conv[0] : conv;
      // найти узел-колесо
      let n = o;
      while (n && n !== fbx) {
        if (/wheel/i.test(n.name)) { wheelEntries.push({ mesh: o, node: n }); break; }
        n = n.parent;
      }
    });
    this.bodyMat = bodyMat;

    // сгруппировать меши по узлам-колёсам
    const byNode = new Map();
    for (const e of wheelEntries) {
      if (!byNode.has(e.node)) byNode.set(e.node, []);
      byNode.get(e.node).push(e.mesh);
    }
    const wheelNodes = [...byNode.entries()].map(([node, meshes]) => {
      const wp = new THREE.Vector3();
      node.getWorldPosition(wp);
      return { node, meshes, x: wp.x, y: wp.y, z: wp.z };
    });

    // классификация: перед = больший Z, правый = больший X
    wheelNodes.sort((a, b) => b.z - a.z);
    const front = wheelNodes.slice(0, 2);
    const rear = wheelNodes.slice(2, 4);
    const assigned = [
      ...front.map((w) => ({ w, front: true, right: w.x > 0 })),
      ...rear.map((w) => ({ w, front: false, right: w.x > 0 })),
    ];

    // пиоты колёс по углам корпуса
    const halfT = PHYS.track / 2, halfL = PHYS.wheelbase / 2;
    const corners = [
      { front: true, right: true, x: halfT, z: halfL },
      { front: true, right: false, x: -halfT, z: halfL },
      { front: false, right: true, x: halfT, z: -halfL },
      { front: false, right: false, x: -halfT, z: -halfL },
    ];

    this.bodyGroup.updateMatrixWorld(true);

    for (const corner of corners) {
      // пивот — в реальном центре меша колеса модели (fallback — константы)
      const match = assigned.find((a) => a.front === corner.front && a.right === corner.right);
      let px = corner.x, pz = corner.z;
      if (match) {
        const gb = new THREE.Box3();
        for (const m of match.w.meshes) gb.expandByObject(m);
        const gcM = gb.getCenter(new THREE.Vector3());
        px = gcM.x; pz = gcM.z;
      }
      const pivot = new THREE.Object3D();
      pivot.position.set(px, -0.05, pz);
      this.bodyGroup.add(pivot);
      const spin = new THREE.Object3D();
      pivot.add(spin);
      // матрицы цепочки корпус→пивот→spin должны быть актуальны ДО переноса
      // мешей: иначе spinInv единичная и смещение пивота учитывается дважды
      pivot.updateMatrixWorld(true);

      if (match) {
        const { node, meshes } = match.w;
        // снять меши со старых родителей, перевести в spin с сохранением мира
        spin.updateMatrixWorld(true);
        const spinInv = new THREE.Matrix4().copy(spin.matrixWorld).invert();
        for (const m of meshes) {
          const world = m.matrixWorld.clone();
          m.removeFromParent();
          spin.add(m);
          m.matrixAutoUpdate = false;
          m.matrix.multiplyMatrices(spinInv, world);
          m.matrix.decompose(m.position, m.quaternion, m.scale);
          m.matrixAutoUpdate = true;
        }
        // Центр геометрии колеса → в происхождение spin, чтобы вращение
        // шло вокруг оси колеса, а не по орбите.
        const gb = new THREE.Box3();
        for (const m of meshes) gb.expandByObject(m);
        const gc = gb.getCenter(new THREE.Vector3());
        const S = this.bodyGroup.worldToLocal(gc.clone()).sub(pivot.position);
        for (const m of meshes) m.position.sub(S);
        // узел-колесо может быть самим мешем: его уже перенесли в spin —
        // удалять нельзя (раньше колёса исчезали именно здесь)
        if (!meshes.includes(node)) node.removeFromParent?.();
      }

      this.wheels.push({
        front: corner.front, right: corner.right, x: px, z: pz,
        pivot, spin,
        omega: 0, comp: 0.12, Fz: 0,
        surf: null, contact: new THREE.Vector3(),
        spinAngle: 0,
      });
    }

    // корпус в группу (fbx сохраняет свой локальный трансформ)
    this.bodyGroup.add(fbx);
    this.fbx = fbx;

    this._dropBlackTrim();
    this._setupLights();
    this._blobShadow();
    return this;
  }

  // Чёрные прямоугольники у крыши: в модели WinP/WinZ (лобовое и заднее стекло)
  // есть непрозрачные группы материала «plastik» (#050505) — они и дают чёрные
  // плоскости над крышей. Удаляем только эти группы; стекло и остальная модель остаются.
  _dropBlackTrim() {
    let removed = 0;
    this.bodyGroup.traverse((o) => {
      if (!o.isMesh || !/^Win[PZ]$/.test(o.name) || !Array.isArray(o.material)) return;
      const keep = [];
      o.material.forEach((m, i) => { if (m.name === 'plastik') keep.push(i); });
      const g = o.geometry;
      if (!g.groups.length || !keep.length) return;
      const dark = new Set(keep);
      const before = g.groups.length;
      g.groups = g.groups.filter((grp) => !dark.has(grp.materialIndex));
      removed += before - g.groups.length;
    });
    this.trimRemoved = removed;
  }

  // =====================================================================
  // Свет / внешние эффекты
  // =====================================================================
  _setupLights() {
    const g = this.bodyGroup;
    // Координаты взяты из геометрии модели (меш base), нос = +Z:
    //   фары «Fari»:  x ±0.50, y 0.12, z 1.78 (лицевая поверхность z 1.81)
    //   фонари «k»:   x ±0.645, y 0.10, z −2.35 (задняя поверхность z −2.36)
    this.headlights = [];
    this.lightCones = [];
    this.lampMats = [];
    this.headHalos = [];
    for (const sx of [-0.5, 0.5]) {
      // источник — в самой фаре (чуть перед линзой), луч уходит вперёд
      const hl = createHeadlight({ color: 3000, intensity: HEAD_I, range: 90, spread: 0.42 });
      hl.position.set(sx, 0.12, 1.86);
      g.add(hl);
      this.headlights.push(hl.userData.spot);
      this.lightCones.push(hl.userData.cone);
      // линза: скруглённый светящийся прямоугольник на поверхности фары
      const m = new THREE.MeshBasicMaterial({ color: 0x1a1a18 });
      const lens = new THREE.Mesh(roundedRectGeometry(0.25, 0.14, 0.05), m);
      lens.position.set(sx, 0.12, 1.815);
      g.add(lens);
      this.lampMats.push(m);
      // мягкий ореол вокруг линзы (виден издалека, без жёсткого контура)
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xffe6bb, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      halo.scale.set(0.8, 0.5, 1);
      halo.position.set(sx, 0.12, 1.84);
      g.add(halo);
      this.headHalos.push(halo);
    }
    // крышевой LED-бар: один мягкий ~6500K spot + конус
    const roof = createRoofLight({ color: 6500, intensity: ROOF_I, range: 60, spread: 0.36 });
    roof.position.set(0, 0.95, 1.55);
    g.add(roof);
    this.roofLights = [roof.userData.spot];
    this.roofCones = [roof.userData.cone];

    // задние фонари: линза на фонаре, точечный красный свет в нём и ореол
    this.tailMats = [];
    this.tailLights = [];
    this.tailHalos = [];
    for (const sx of [-0.645, 0.645]) {
      const m = new THREE.MeshBasicMaterial({ color: 0xa01208 });
      const lens = new THREE.Mesh(roundedRectGeometry(0.18, 0.06, 0.025), m);
      lens.rotation.y = Math.PI;               // лицом назад
      lens.position.set(sx, 0.10, -2.365);
      g.add(lens);
      this.tailMats.push(m);
      const pl = createTailLight({ intensity: 0.6, range: 7 });
      pl.position.set(sx, 0.10, -2.45);
      g.add(pl);
      this.tailLights.push(pl);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff3a22, transparent: true, opacity: 0.35,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      halo.scale.set(0.5, 0.3, 1);
      halo.position.set(sx, 0.10, -2.42);
      g.add(halo);
      this.tailHalos.push(halo);
    }
    // красное пятно на снегу за машиной: круглая радиальная текстура, без рамки
    this.tailPool = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.6),
      new THREE.MeshBasicMaterial({
        map: glowTexture(), color: 0xff2a18, transparent: true, opacity: 0.08,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      })
    );
    this.tailPool.rotation.x = -Math.PI / 2;
    this.tailPool.position.set(0, -0.52, -3.3);
    g.add(this.tailPool);
  }

  _blobShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const grd = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grd.addColorStop(0, 'rgba(0,0,0,0.9)');
    grd.addColorStop(0.55, 'rgba(0,0,0,0.45)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 6.6),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.6, depthWrite: false })
    );
    shadow.rotation.x = -Math.PI / 2;
    this.blobShadow = shadow;
    this.scene.add(shadow);
  }

  setColor(hex) {
    this.colorHex = hex;
    if (this.bodyMat) this.bodyMat.color.setHex(hex);
  }

  // Модель смотрит носом в −Z? Определяем по узлам-подсказкам.
  _modelFacesBack(fbx) {
    let frontZ = 0, frontN = 0, rearZ = 0, rearN = 0;
    const p = new THREE.Vector3();
    fbx.traverse((o) => {
      const n = (o.name || '').toLowerCase();
      const isFront = /kapot|bonnet|pbamp|windscreen/.test(n) || /^wheel_[lp]_p$/.test(n);
      const isRear = /(^|[^a-z])bag([^a-z]|$)|boot|zbamp/.test(n) || /^wheel_[lp]_z$/.test(n);
      if (isFront) { o.getWorldPosition(p); frontZ += p.z; frontN++; }
      else if (isRear) { o.getWorldPosition(p); rearZ += p.z; rearN++; }
    });
    if (!frontN || !rearN) return false;   // нет подсказок — оставляем +Z
    return frontZ / frontN < rearZ / rearN;
  }

  // =====================================================================
  // Постановка на дорогу
  // =====================================================================
  placeOnRoad(t, lateral = 0) {
    const N = this.road.n;
    this.placeOnIndex(Math.floor(t * N) % N, lateral);
  }

  // постановка по индексу сэмпла (кольцо или открытый сегмент)
  placeOnIndex(i, lateral = 0) {
    const nx = this.road.tanZ[i], nz = -this.road.tanX[i];
    const x = this.road.x[i] + nx * lateral;
    const z = this.road.z[i] + nz * lateral;
    this.pos.set(x, this.road.heightAt(x, z) + 0.53, z);
    this.yaw = Math.atan2(this.road.tanX[i], this.road.tanZ[i]);
    this.vel.set(0, 0, 0);
    this.yawRate = this.pitch = this.roll = this.pitchRate = this.rollRate = 0;
    this.vy = 0;
    this.rpm = PHYS.idleRpm;
    this.gear = 0; this.inReverse = false;
    this.sink = 0;
    // сразу ставим корпус и колёса (до первого update — камера в салоне)
    this.bodyGroup.position.copy(this.pos);
    this.bodyGroup.rotation.set(0, this.yaw, 0);
    this.bodyGroup.updateMatrixWorld(true);
    this.syncVisuals();
  }

  // =====================================================================
  // Шаг
  // =====================================================================
  update(dt) {
    dt = Math.min(dt, 0.05);
    // синхронизируем матрицу корпуса до расчёта подвески
    this.bodyGroup.position.copy(this.pos);
    this.bodyGroup.rotation.set(-this.pitch, this.yaw, -this.roll);
    this.bodyGroup.updateMatrixWorld(true);

    const sub = 1 / 120;
    let left = dt, guard = 0;
    while (left > 1e-5 && guard++ < 8) {
      const h = Math.min(sub, left);
      this._step(h);
      left -= h;
    }
    this.applyBarrierForces(dt);
    this.applyTreeForces();

    this.bodyGroup.position.copy(this.pos);
    this.bodyGroup.rotation.set(-this.pitch, this.yaw, -this.roll);
    this.bodyGroup.updateMatrixWorld(true);

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.odometer += this.speed * dt;
    this.syncVisuals();
  }

  _step(dt) {
    const yaw = this.yaw;
    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw);
    const rgtX = Math.cos(yaw), rgtZ = -Math.sin(yaw);
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const vLong0 = this.vel.x * fwdX + this.vel.z * fwdZ;
    const vLat0 = this.vel.x * rgtX + this.vel.z * rgtZ;

    // ---- руль (плавный довод) ----
    const maxSteer = lerp(0.60, 0.34, smoothstep(0, 24, speed));
    // вход: +1 = вправо (D, правый стик). Физика: положительный угол руля = влево
    // (поворот yaw+ и правое колесо -X), поэтому знак инвертируем здесь.
    const target = -clamp(this.input.steer, -1, 1) * maxSteer;
    const rate = Math.abs(target) > Math.abs(this.steerAngle) ? 3.6 : 5.2;
    this.steerAngle += clamp(target - this.steerAngle, -rate * dt, rate * dt);

    // ---- двигатель / КПП ----
    this._driveline(dt);
    this._shiftLogic(dt);

    // ---- подвеска ----
    this._euler.set(-this.pitch, yaw, -this.roll);
    this._downW.copy(DOWN).applyEuler(this._euler);

    const comps = [[], []];
    let FzTotal = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      this._attach.set(w.x, -0.05, w.z).applyMatrix4(this.bodyGroup.matrixWorld);
      const gh = this.road.heightAt(this._attach.x, this._attach.z);
      const Lneed = this._attach.y - gh - PHYS.wheelRadius;

      // вертикальная скорость точки крепления:
      // rotation = (−pitch, yaw, −roll) → (ω×r)_y = pitchRate·rLz − rollRate·rLx
      const rx = this._attach.x - this.pos.x;
      const rz = this._attach.z - this.pos.z;
      const rLx = rx * rgtX + rz * rgtZ;
      const rLz = rx * fwdX + rz * fwdZ;
      const vAttY = this.vy + this.pitchRate * rLz - this.rollRate * rLx;

      const rawComp = PHYS.suspRest - Lneed;
      let comp = clamp(rawComp, 0, 0.235);
      w.comp = comp;

      let Fz = PHYS.suspK * comp + PHYS.suspC * (-vAttY);
      // жёсткий упор хода — пропорционально перегрузу
      if (rawComp > 0.235) Fz += PHYS.suspBumpK * (rawComp - 0.235);
      w.Fz = Math.max(0, Fz);

      // контакт
      const springLen = PHYS.suspRest - comp;
      w.contact.copy(this._attach).addScaledVector(this._downW, springLen + PHYS.wheelRadius);
      w.surf = this.road.surfaceAt(w.contact.x, w.contact.z);
      comps[w.front ? 0 : 1].push(w);
      FzTotal += w.Fz;
    }
    // стабилизаторы: переброс нагрузки на более сжатое колесо
    const arb = (pair) => {
      if (pair.length < 2) return;
      const d = (pair[0].comp - pair[1].comp) * PHYS.antiRoll;
      pair[0].Fz = Math.max(0, pair[0].Fz + d);
      pair[1].Fz = Math.max(0, pair[1].Fz - d);
    };
    arb(comps[0]); arb(comps[1]);

    // ---- тормоза / ABS / ESC ----
    const absOn = this.assistMode !== 'off';
    const escOn = this.assistMode === 'abs-esc';
    const brakeF = this.input.brake;
    const brakeDemandF = brakeF > 0 ? lerp(0.2, 1, brakeF) * PHYS.brakeTorqueMax : 0;
    const brakeDemandR = brakeF > 0 ? lerp(0.2, 1, brakeF) * PHYS.brakeTorqueRear : 0;
    const hb = this.input.handbrake ? PHYS.handbrakeTorque : 0;

    let escMoment = 0;
    if (escOn && speed > 4) {
      const desired = (speed * Math.tan(this.steerAngle)) / PHYS.wheelbase;
      const err = this.yawRate - desired;
      if (Math.abs(err) > 0.32) {
        escMoment = clamp((desired - this.yawRate) * PHYS.yawInertia * 1.1, -4500, 4500);
        this._escActive = true;
      } else this._escActive = false;
    } else this._escActive = false;

    // ---- тяга ----
    const ratio = this._gearRatio();
    const torqueTotal = this.engineTorque * ratio * PHYS.drivelineEff;
    const split = this.driveMode === 0 ? [0, 0, 0.5, 0.5] : [0.25, 0.25, 0.25, 0.25];
    const drivenAvg = this.driveMode === 0
      ? (this.wheels[2].omega + this.wheels[3].omega) / 2
      : (this.wheels[0].omega + this.wheels[1].omega + this.wheels[2].omega + this.wheels[3].omega) / 4;

    let Flong = 0, Flat = 0, Mpitch = 0, Mroll = 0, Myaw = 0;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const surf = w.surf;
      let mu = surf.mu * lerp(1, 0.66, this.sink);
      const Fz = w.Fz;
      const FmaxL = mu * Fz * 1.06;
      const FmaxT = mu * Fz;

      // межосевая блокировка
      let Tdrive = torqueTotal * split[i];
      if (this.driveMode === 2) {
        Tdrive += clamp((drivenAvg - w.omega) * 45, -1600, 1600) * 0.3;
      }
      let Tbrake = w.front ? brakeDemandF : brakeDemandR;
      if (!w.front && hb) Tbrake += hb;
      // ESC — лёгкое подтормаживание внешней пары
      if (escMoment !== 0) {
        const outer = Math.sign(escMoment) > 0 ? 1 : -1; // >0 — доворачиваем вправо → тормозим левые?
        // проще: тормозим то колесо, которое «убегает» наружу поворота
        const side = w.right ? 1 : -1;
        if (side === outer) Tbrake += Math.abs(escMoment) * 0.12;
      }

      const vLong = this._wheelLongVel(w, fwdX, fwdZ, rgtX, rgtZ);
      const vLat = this._wheelLatVel(w, fwdX, fwdZ, rgtX, rgtZ);

      // --- система колеса: переднее повёрнуто на угол руля δ ---
      // Скольжение считается ОТНОСИТЕЛЬНО плоскости колеса, иначе
      // руль не даёт боковой силы.
      const delta = w.front ? this.steerAngle : 0;
      const cd = Math.cos(delta), sd = Math.sin(delta);
      const vH = vLong * cd + vLat * sd;   // вдоль колеса
      const vW = vLat * cd - vLong * sd;   // поперёк (вправо от колеса)

      // проскальзывание от текущего вращения
      let kappa = (w.omega * PHYS.wheelRadius - vH) / Math.max(Math.abs(vH), 1.2);
      // ABS: ограничиваем блокировку
      if (absOn && Tbrake > 0 && this.input.brake > 0.05 && Math.abs(kappa) > PHYS.absThreshold) {
        Tbrake *= 0.22;
      }

      // --- целевые силы контакта в системе колеса ---
      const k0 = PHYS.longPeakSlip;
      let FlT = FmaxL * longCurve(kappa / k0);
      FlT -= surf.roll * Fz * Math.tanh(vH * 2.0);

      const alpha = Math.atan2(vW, Math.max(Math.abs(vH), 0.4));
      const a0 = PHYS.latPeakSlip * (surf.type === 'ice' ? 2.0 : surf.type === 'deep' ? 1.5 : 1);
      let FtT = -FmaxT * slipCurve(alpha / a0);

      // фрикционный круг — на целях
      const comb = Math.hypot(FlT / (FmaxL + 1e-3), FtT / (FmaxT + 1e-3));
      if (comb > 1) { FlT /= comb; FtT /= comb; }

      // глубокий снег — вязкое удержание
      if (surf.type === 'deep') {
        const dragK = (0.8 + this.sink * 3.2) * (0.4 + surf.depth) * 750;
        FlT -= dragK * Math.tanh(vH * 1.4);
        FtT -= dragK * 0.7 * Math.tanh(vW * 1.4);
      }

      // Релаксация силы шины (длина свободного хода) — в системе колеса
      if (w.Flw === undefined) { w.Flw = 0; w.Ftw = 0; }
      const tau = clamp(0.45 / Math.max(Math.abs(vH), 2.5), dt, 0.12);
      const relax = 1 - Math.exp(-dt / tau);
      w.Flw += (FlT - w.Flw) * relax;
      w.Ftw += (FtT - w.Ftw) * relax;
      const Flw = w.Flw, Ftw = w.Ftw;

      // поворот силы из системы колеса в систему кузова
      const Ff = Flw * cd - Ftw * sd;   // вперёд
      const Fr = Flw * sd + Ftw * cd;   // вправо

      // --- вращение колеса: тяга − тормоз − реакция дороги ---
      const I = PHYS.wheelInertia;
      let Tnet = Tdrive - Flw * PHYS.wheelRadius;
      if (Tbrake > 0) {
        const dStop = (Tbrake * dt) / I;
        if (Math.abs(w.omega) <= dStop && Math.abs(Tdrive) < 1) {
          w.omega = 0;
          Tnet = 0;
        } else {
          Tnet -= Tbrake * Math.sign(w.omega || vH || 1);
        }
      }
      const omegaPrev = w.omega;
      w.omega += (Tnet / I) * dt;
      if (Tbrake > 0 && Math.sign(w.omega) !== Math.sign(omegaPrev) && Math.abs(Tdrive) < 1) {
        w.omega = 0;
      }

      // к моментам корпуса
      Mpitch += Fz * w.z;
      Mroll += -Fz * w.x;
      Myaw += w.z * Fr - w.x * Ff;
      Flong += Ff;
      Flat += Fr;

      w.spinAngle += w.omega * dt;
      w._Fl = Ff; w._Ft = Fr;
    }

    // моменты от сил в плоскости (высота центра масс)
    Mpitch += Flong * PHYS.cgHeight * 0.6;
    Mroll += -Flat * PHYS.cgHeight * 0.8;
    Myaw += escMoment;

    // демпфирование собственных колебаний
    Mpitch += -this.pitchRate * PHYS.pitchDamp;
    Mroll += -this.rollRate * PHYS.rollDamp;
    Myaw += -this.yawRate * 30;

    // ---- интегрирование ----
    const m = PHYS.mass;
    const Fx = rgtX * Flat + fwdX * Flong;
    const FzW = rgtZ * Flat + fwdZ * Flong;
    this.vel.x += (Fx / m) * dt;
    this.vel.z += (FzW / m) * dt;

    // аэродинамическое сопротивление
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const drag = 0.03 * sp + 0.0012 * sp * sp;
    if (sp > 0.01) {
      this.vel.x -= (this.vel.x / sp) * drag * dt;
      this.vel.z -= (this.vel.z / sp) * drag * dt;
    }
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // вертикаль
    this.vy += ((FzTotal / m) - 9.81) * dt;
    this.pos.y += this.vy * dt;

    // углы
    this.pitchRate += (Mpitch / PHYS.pitchInertia) * dt;
    this.rollRate += (Mroll / PHYS.rollInertia) * dt;
    this.yawRate += (Myaw / PHYS.yawInertia) * dt;
    this.pitch += this.pitchRate * dt;
    this.roll += this.rollRate * dt;
    this.yaw += this.yawRate * dt;

    this.pitch = clamp(this.pitch, -0.32, 0.32);
    this.roll = clamp(this.roll, -0.38, 0.38);
    this.pitchRate = clamp(this.pitchRate, -2.2, 2.2);
    this.rollRate = clamp(this.rollRate, -2.2, 2.2);
    this.yawRate = clamp(this.yawRate, -2.6, 2.6);

    // страховка: не провалиться под землю
    const gh = this.road.heightAt(this.pos.x, this.pos.z);
    const minY = gh + 0.30;
    if (this.pos.y < minY) {
      this.pos.y = minY;
      if (this.vy < 0) this.vy *= -0.12;
    }

    this._sinkLogic(dt, speed);
  }

  _wheelLongVel(w, fx, fz, rx, rz) {
    const px = w.contact.x - this.pos.x;
    const pz = w.contact.z - this.pos.z;
    const rLx = px * rx + pz * rz;
    const rLz = px * fx + pz * fz;
    return (this.vel.x * fx + this.vel.z * fz) - this.yawRate * rLx;
  }
  _wheelLatVel(w, fx, fz, rx, rz) {
    const px = w.contact.x - this.pos.x;
    const pz = w.contact.z - this.pos.z;
    const rLz = px * fx + pz * fz;
    return (this.vel.x * rx + this.vel.z * rz) + this.yawRate * rLz;
  }

  _gearRatio() {
    const low = this.lowRange ? PHYS.lowRange : 1;
    if (this.inReverse) return PHYS.reverseRatio * PHYS.finalDrive * low;
    return PHYS.gearRatios[this.gear] * PHYS.finalDrive * low;
  }

  // =====================================================================
  // Двигатель и коробка
  // =====================================================================
  _driveline(dt) {
    const driven = this.driveMode === 0
      ? [this.wheels[2].omega, this.wheels[3].omega]
      : this.wheels.map((w) => w.omega);
    let avg = 0;
    for (const o of driven) avg += o;
    avg /= driven.length;

    const ratio = this._gearRatio();
    const wheelRpm = Math.abs(avg * ratio * 60 / (2 * Math.PI));
    const th = this.input.throttle;
    const engaged = smoothstep(100, 650, wheelRpm);

    let targetRpm;
    if (this.shiftTimer > 0) targetRpm = this.rpm;
    else if (wheelRpm > PHYS.idleRpm) targetRpm = wheelRpm;
    else targetRpm = PHYS.idleRpm + th * 2800 * (1 - engaged);
    targetRpm = clamp(targetRpm, PHYS.idleRpm, PHYS.redline);
    this.rpm = damp(this.rpm, targetRpm, this.shiftTimer > 0 ? 7 : 11, dt);

    // кривая момента
    let T = 0;
    const pts = PHYS.torqueCurve;
    for (let i = 0; i < pts.length - 1; i++) {
      const [r0, t0] = pts[i], [r1, t1] = pts[i + 1];
      if (this.rpm >= r0 && this.rpm <= r1) {
        T = lerp(t0, t1, (this.rpm - r0) / (r1 - r0));
        break;
      }
      if (i === pts.length - 2 && this.rpm > r1) T = t1;
    }
    T *= smoothstep(PHYS.redline + 100, PHYS.redline - 500, this.rpm);

    let torque = th * T * lerp(0.5, 1.0, engaged);
    // торможение двигателем — против вращения
    if (th < 0.05) {
      torque += -Math.sign(avg) * T * 0.18 * smoothstep(350, 1100, wheelRpm);
    }
    if (this.shiftTimer > 0) torque *= 0.2;
    this.engineTorque = torque;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
  }

  _shiftLogic(dt) {
    // решения коробки — от скорости машины, а не от пробуксующих колёс,
    // иначе выстрел тяги «качает» передачи туда-сюда
    const speedNow = Math.hypot(this.vel.x, this.vel.z);
    const ratioNow = this._gearRatio();
    const vehRpm = (speedNow / PHYS.wheelRadius) * Math.abs(ratioNow) * 9.5493;

    if (this.input.gearUp && !this._prevGearUp) {
      if (this.inReverse) { this.inReverse = false; this.gear = 0; this.shiftTimer = 0.12; }
      else if (this.gear < PHYS.gearRatios.length - 1) { this.gear++; this.shiftTimer = PHYS.shiftTime; }
      this.autoMode = false;
    }
    if (this.input.gearDown && !this._prevGearDown) {
      if (!this.inReverse && this.gear === 0) { this.inReverse = true; this.shiftTimer = PHYS.shiftTime; }
      else if (this.gear > 0 && !this.inReverse) { this.gear--; this.shiftTimer = PHYS.shiftTime; }
      this.autoMode = false;
    }
    this._prevGearUp = this.input.gearUp;
    this._prevGearDown = this.input.gearDown;

    const sp = this.speed;
    if (this.autoMode) {
      // тормоз на месте → задний ход; газ в R → вперёд
      if (this.inReverse && this.input.throttle > 0.1 && sp < 1.5) {
        this.inReverse = false; this.gear = 0; this.shiftTimer = 0.1;
      } else if (!this.inReverse && this.input.brake > 0.6 && sp < 0.8 && this.input.throttle < 0.05) {
        this._revHold += dt;
        if (this._revHold > 0.4) { this.inReverse = true; this.gear = 0; this.shiftTimer = 0.1; this._revHold = 0; }
      } else this._revHold = 0;

      if (this.shiftTimer <= 0 && !this.inReverse) {
        if (vehRpm > PHYS.autoUpRpm && this.gear < PHYS.gearRatios.length - 1 && this.input.throttle > 0.05) {
          this.gear++; this.shiftTimer = PHYS.shiftTime;
        } else if (vehRpm < PHYS.autoDownRpm && this.gear > 0) {
          this.gear--; this.shiftTimer = PHYS.shiftTime;
        }
      }
    }
  }

  // =====================================================================
  // Увязание в снегу / раскачка
  // =====================================================================
  _sinkLogic(dt, speed) {
    let deep = 0, spin = 0;
    for (const w of this.wheels) {
      if (w.surf && w.surf.type === 'deep') deep++;
      spin += Math.abs(w.omega);
    }
    const wheelspin = spin / 4 > 7 && speed < 1.2;
    if (deep >= 2 && wheelspin) {
      this.sink = Math.min(1, this.sink + dt * 0.30 * (this.lowRange ? 0.5 : 1));
    } else if (speed > 2.5) {
      this.sink = Math.max(0, this.sink - dt * 0.55);
    } else if (!wheelspin) {
      this.sink = Math.max(0, this.sink - dt * 0.14);
    }
    // раскачка: смена направления тяги отпускает
    if (this.sink > 0.4 && this.input.throttle > 0.3) {
      const nowDir = this.inReverse ? -1 : 1;
      if (this._lastDir !== undefined && nowDir !== this._lastDir) {
        this.sink = Math.max(0, this.sink - 0.24);
      }
      this._lastDir = nowDir;
    }
    this.stuckHint = this.sink > 0.55 && speed < 1;
  }

  // =====================================================================
  // Отбойник серпантина
  // =====================================================================
  // столкновение со стволами: корпус — отрезок вдоль машины (три точки),
  // каждая точка отталкивается от ближайших стволов; часть скорости в стену теряется
  applyTreeForces() {
    const obs = this.obstacles;
    if (!obs || !obs.count) return;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const R = 0.95;                       // полуширина корпуса
    for (const a of [0, 1.6, -1.6]) {
      const cx = this.pos.x + fx * a, cz = this.pos.z + fz * a;
      const list = obs.near(cx, cz, R + 0.6, this._treeList || (this._treeList = []));
      for (const o of list) {
        const dx = cx - o.x, dz = cz - o.z;
        const dist = Math.hypot(dx, dz);
        const minD = o.r + R;
        if (dist >= minD || dist < 1e-6) continue;
        const nx = dx / dist, nz = dz / dist;
        const pen = minD - dist;
        this.pos.x += nx * pen;
        this.pos.z += nz * pen;
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) {
          // отскок с потерей энергии (коэф. восстановления ~0.2) и трение о ствол
          this.vel.x -= nx * vn * 1.2;
          this.vel.z -= nz * vn * 1.2;
          this.vel.x *= 0.92;
          this.vel.z *= 0.92;
          this.treeHit = Math.min(1, (this.treeHit || 0) + 0.25);
        }
      }
    }
    this.treeHit = Math.max(0, (this.treeHit || 0) - 0.02);
  }

  applyBarrierForces(dt) {
    const near = this.road.nearest(this.pos.x, this.pos.z);
    if (this.road.zoneAt(near.t) !== 'mountain') { this.hitBarrier = Math.max(0, this.hitBarrier - dt * 3); return; }
    const half = this.road.halfW[near.i];
    const limit = half + 1.35;
    const over = Math.abs(near.d) - limit;
    if (over <= 0) { this.hitBarrier = Math.max(0, this.hitBarrier - dt * 3); return; }
    const nx = this.road.tanZ[near.i], nz = -this.road.tanX[near.i];
    const sgn = Math.sign(near.d);
    const F = Math.min(over * 70000, 110000);
    this.vel.x -= nx * sgn * (F / PHYS.mass) * dt;
    this.vel.z -= nz * sgn * (F / PHYS.mass) * dt;
    const tx = this.road.tanX[near.i], tz = this.road.tanZ[near.i];
    const vt = this.vel.x * tx + this.vel.z * tz;
    const dampK = Math.min(1, dt * 4.0);
    this.vel.x -= tx * vt * dampK;
    this.vel.z -= tz * vt * dampK;
    this.hitBarrier = over > 0.35 ? 1 : Math.max(0.3, this.hitBarrier - dt * 3);
  }

  // =====================================================================
  // Колёса и тень
  // =====================================================================
  syncVisuals() {
    for (const w of this.wheels) {
      const springLen = PHYS.suspRest - w.comp;
      w.pivot.position.y = -0.05 - springLen;
      if (w.front) w.pivot.rotation.y = this.steerAngle;
      w.spin.rotation.x = w.spinAngle;
    }
    if (this.blobShadow) {
      const gh = this.road.heightAt(this.pos.x, this.pos.z);
      this.blobShadow.position.set(this.pos.x, gh + 0.05, this.pos.z);
      this.blobShadow.rotation.z = this.yaw;
      const alt = clamp(this.pos.y - gh, 0, 2.5);
      this.blobShadow.material.opacity = 0.6 * (1 - alt / 2.5);
    }
    // свет
    if (!this.headlights) return;
    const headI = this.lightsOn ? HEAD_I : 0;
    const headVis = this.lightsOn;
    for (const sl of this.headlights) sl.intensity = headI;
    for (const m of this.lampMats) m.color.setHex(headVis ? 0xfff3d2 : 0x1a1a18);
    for (const h of this.headHalos) h.material.opacity = headVis ? 0.5 : 0;
    for (const cone of this.lightCones) cone.material.opacity = headVis ? CONE_OP : 0;
    const roofI = this.roofOn ? ROOF_I : 0;
    for (const sl of this.roofLights) sl.intensity = roofI;
    for (const cone of this.roofCones) cone.material.opacity = this.roofOn ? CONE_OP * 0.5 : 0;

    const braking = this.input.brake > 0.05 || this.input.handbrake;
    for (const m of this.tailMats) m.color.setHex(braking ? 0xff3018 : 0xa01208);
    for (const l of this.tailLights) l.intensity = braking ? 2.2 : 0.6;
    for (const h of this.tailHalos) h.material.opacity = braking ? 0.9 : 0.35;
    this.tailPool.material.opacity = braking ? 0.3 : 0.08;
  }
}
