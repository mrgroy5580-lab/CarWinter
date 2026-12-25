// ============================================================================
// Освещение ночного зимнего мира: холодный голубовато-серый рассеянный свет
// (6500–8000K), луна-направленный источник, плотный высотный туман. Тёплые
// источники (фары 2700–3200K, красные стопы, янтарные фонари) добавляются
// на машине через createHeadlight()/createRoofLight().
// ============================================================================

import * as THREE from 'three';
import { WORLD, CAR_COLORS } from './config.js';

export function kelvinToRGB(k) {
  // приблизительная аппроксимация цветовой температуры → RGB (0..1)
  k = k / 100;
  let r, g, b;
  if (k <= 66) { r = 255; g = 99.47 * Math.log(k) - 161.12; }
  else { r = 329.7 * Math.pow(k - 60, -0.1332); g = 288.12 * Math.pow(k - 60, -0.0755); }
  b = k >= 66 ? 255 : (k <= 19 ? 0 : 138.52 * Math.log(k - 10) - 305.04);
  return new THREE.Color(
    Math.min(1, r / 255), Math.min(1, g / 255), Math.min(1, b / 255)
  );
}

export function setupLights(scene) {
  const ambient = new THREE.AmbientLight(0x6f86b8, 0.55);   // холодный ambient
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(
    new THREE.Color(0x9fb4d8),   // небо
    new THREE.Color(0x223044),   // снег/земля (отражённый холод)
    0.35
  );
  scene.add(hemi);

  // луна — мягкий направленный, слегка голубой
  const moonColor = kelvinToRGB(7200);
  const moon = new THREE.DirectionalLight(moonColor, 0.45);
  moon.position.set(-60, 90, -40);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  const s = WORLD.fogDensity ? 120 : 120;
  moon.shadow.camera.left = -s; moon.shadow.camera.right = s;
  moon.shadow.camera.top = s; moon.shadow.camera.bottom = -s;
  moon.shadow.camera.near = 1; moon.shadow.camera.far = 320;
  moon.shadow.bias = -0.0004;
  scene.add(moon);
  scene.add(moon.target);

  return { ambient, hemi, moon, moonColor };
}

// Мягкий объёмный конус (короткий, в тумане) — аддитивная полупрозрачная
// текстура-градиент, нарисованная вручную. Направлен вдоль +Z локально.
function makeConeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _coneTex = { tex: null };
function coneTexture() {
  if (!_coneTex.tex) _coneTex.tex = makeConeTexture();
  return _coneTex.tex;
}

/**
 * Создаёт фару: реальный SpotLight + объёмный конус-«луч» в тумане.
 * Возвращает группу, которую нужно прикрепить к передней части машины
 * (локально смотрит вдоль +Z).
 */
export function createHeadlight({ color = 3000, intensity = 14, range = 55, spread = 0.5 } = {}) {
  const group = new THREE.Group();

  const col = kelvinToRGB(color);
  const spot = new THREE.SpotLight(col, intensity, range, spread, 0.45, 1.4);
  spot.position.set(0, 0, 0);
  // луч — далеко вперёд и чуть вниз: пятно на дороге ~25–35 м, а не у бампера
  spot.target.position.set(0, -0.6, 30);
  group.add(spot);
  group.add(spot.target);

  // объёмный луч: конус с аддитивным градиентом
  const coneLen = range * 0.62;
  const coneGeo = new THREE.ConeGeometry(Math.tan(spread) * coneLen * 0.9, coneLen, 24, 1, true);
  // переносим вершину в origin, ось — +Z
  coneGeo.translate(0, -coneLen / 2, 0);
  coneGeo.rotateX(-Math.PI / 2);
  const coneMat = new THREE.MeshBasicMaterial({
    color: col,
    map: coneTexture(),
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  group.add(cone);

  group.userData = { spot, cone, setIntensity: (i) => { spot.intensity = i; coneMat.opacity = 0.12 + i * 0.012; } };
  return group;
}

// Радиальное мягкое свечение (ореол фар/фонарей, пятна на снегу): альфа
// плавно спадает к нулю у края, поэтому у спрайтов и плоскостей нет рамок.
const _glowTex = { tex: null };
export function glowTexture() {
  if (!_glowTex.tex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0.0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.18, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    _glowTex.tex = tex;
  }
  return _glowTex.tex;
}

/** Плоская линза со скруглёнными углами, лицом к +Z. */
export function roundedRectGeometry(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return new THREE.ShapeGeometry(s, 6);
}

/** Тёплый крышевой/салонный свет — мягкий короткий конус. */
export function createRoofLight({ color = 3300, intensity = 5, range = 18, spread = 0.7 } = {}) {
  const group = new THREE.Group();
  const col = kelvinToRGB(color);
  const spot = new THREE.SpotLight(col, intensity, range, spread, 0.6, 1.2);
  spot.position.set(0, 0, 0);
  spot.target.position.set(0, -0.8, 30);
  group.add(spot);
  group.add(spot.target);

  const coneLen = range * 0.7;
  const coneGeo = new THREE.ConeGeometry(Math.tan(spread) * coneLen * 0.9, coneLen, 20, 1, true);
  coneGeo.translate(0, -coneLen / 2, 0);
  coneGeo.rotateX(-Math.PI / 2);
  const coneMat = new THREE.MeshBasicMaterial({
    color: col, map: coneTexture(), transparent: true, opacity: 0.18,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  group.add(new THREE.Mesh(coneGeo, coneMat));
  group.userData = { spot, cone: group.children[2], setIntensity: (i) => { spot.intensity = i; } };
  return group;
}

/** Красный стоп-сигнал: точечный источник + яркая эмиссия на материале. */
export function createTailLight({ intensity = 4, range = 12 } = {}) {
  const light = new THREE.PointLight(0xff2a18, intensity, range, 2.0);
  return light;
}
