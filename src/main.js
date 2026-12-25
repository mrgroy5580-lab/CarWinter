// ============================================================================
// CARWINTER — точка входа: сцена, цикл, камеры, связка модулей.
// ============================================================================

import * as THREE from 'three';
import { WORLD, CAM, PHYS, CAR_COLORS } from './config.js';
import { World } from './world.js';
import { Vehicle } from './vehicle.js';
import { Interior } from './interior.js';
import { Snow } from './snow.js';
import { Minimap } from './minimap.js';
import { loadHouseModels } from './props.js';
import { Audio } from './audio.js';
import { Controls } from './controls.js';
import { Hud } from './hud.js';
import { clamp, damp, lerp, smoothstep } from './utils.js';
import { PATHS, loadGLTF, SignLibrary, prepareRocks } from './assets.js';
import { SnowMaterials } from './snowmat.js';
import { Trails } from './trails.js';
import { Effects } from './effects.js';
import { setupLights } from './lighting.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const app = document.getElementById('app');
const loadBar = document.getElementById('loadBar');
const setProgress = (p, label) => {
  loadBar.style.width = `${Math.round(p * 100)}%`;
  if (label) document.querySelector('#loading span').textContent = label;
};

// ---------- рендерер ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0f18);
const camera = new THREE.PerspectiveCamera(CAM.fovChase, innerWidth / innerHeight, 0.1, 3000);

// свободная камера: тянуть мышью — вращать, колесо — приблизить/отдалить.
// Панорамирование выключено: цель всегда — машина.
const orbit = new OrbitControls(camera, renderer.domElement);   // свободная камера
orbit.enabled = false;
orbit.enableDamping = true;
orbit.dampingFactor = 0.08;
orbit.enablePan = false;
orbit.minDistance = 2.5;
orbit.maxDistance = 70;
orbit.maxPolarAngle = Math.PI * 0.48;   // камера не уходит под снег

// ---------- состояние ----------
let world, vehicle, interior, snow, hud, snowMats, trails, effects, lights, minimap;
const audio = new Audio();
const controls = new Controls();
let started = false;
let paused = false;
let timers = [];
let viewMode = 'interior';   // 'interior' | 'chase' | 'free'
const VIEW_NAMES = { interior: 'вид: салон', chase: 'вид: 3-е лицо', free: 'вид: свободная камера (мышь)' };
const VIEW_ORDER = ['interior', 'chase', 'free'];

const chasePos = new THREE.Vector3();
const chaseLook = new THREE.Vector3();
let wiperSndT = 0;

// направления для бликов снега (к источнику света, мировые координаты)
const MOON_DIR = new THREE.Vector3(-60, 90, -40).normalize();
const _headDir = new THREE.Vector3();
const _moonPos = new THREE.Vector3(-60, 90, -40);
// поверхности → тип следа (см. trails.js)
const TRACK_OF = { rut: 'packed', packed: 'packed', ice: 'ice', deep: 'deep', shoulder: 'deep' };

const settle = (p) => p.catch((e) => { console.warn('Ассет не загружен:', e); return null; });

// ---------- загрузка ----------
async function boot() {
  setProgress(0.05, 'Свет и снег…');
  lights = setupLights(scene);
  snowMats = new SnowMaterials();

  setProgress(0.12, 'Строим дорогу…');
  world = new World(scene, snowMats);

  setProgress(0.3, 'Знаки и валуны…');
  const [signG, rockG, houses] = await Promise.all([
    settle(loadGLTF(PATHS.signs)),
    settle(loadGLTF(PATHS.rocks)),
    settle(loadHouseModels()),
  ]);
  if (signG) world.placeSigns(new SignLibrary(signG.scene));
  if (rockG) world.placeRocks(prepareRocks(rockG.scene));
  if (houses) world.placeModels(houses);

  setProgress(0.5, 'Загружаем машину…');
  vehicle = new Vehicle(scene, world.road, CAR_COLORS[0].hex);
  vehicle.obstacles = world.obstacles;
  minimap = new Minimap(world.road);
  await vehicle.load();
  vehicle.fbx?.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  setProgress(0.8, 'Салон и следы…');
  vehicle.placeOnIndex(world.spawnIndex, 0);

  interior = new Interior(vehicle.bodyGroup);
  snow = new Snow(scene);
  trails = new Trails(scene, { maxLeaves: 2200, heightAt: (x, z) => world.road.heightAt(x, z) });
  effects = new Effects(renderer, scene, camera, { width: innerWidth, height: innerHeight });

  hud = new Hud(() => start());
  hud.onColor = (hex) => vehicle.setColor(hex);
  hud.onResume = () => setPaused(false);
  hud.onRespawn = () => respawn();
  hud.onQuit = () => quitToMenu();

  // стартовая камера — сразу в салоне
  placeInteriorCamera();
  setProgress(1, 'Готово');

  renderer.setAnimationLoop(loop);
  setTimeout(() => {
    document.getElementById('loading').classList.add('hidden');
    document.getElementById('menu').classList.remove('hidden');
  }, 350);
}

function start() {
  if (started) return;
  started = true;
  paused = false;
  controls.enabled = true;
  if (!audio.ctx) {
    audio.init();
    audio.setRadioVolume(0.6);
  } else {
    audio.ctx.resume?.();
  }

  const hints = [
    ['W — газ, S — тормоз. Держите дистанцию: машина тяжёлая.', 500],
    ['A / D — руль. На льду сброс газа в повороте вызовет занос.', 6500],
    ['V — вид из салона / 3-е лицо. X — дворники, C — печка.', 12500],
    ['Tab — ABS+ESC, F — привод (ЗП→4WD→блокировка), G — пониженный.', 18500],
    ['R — радио. L — допсвет на крыше. Пробел — ручник.', 24500],
    ['V — салон → 3-е лицо → свободная камера: мышью вращать, колесом приблизить.', 29000],
    ['ESC — пауза: продолжить, возродиться на дороге или выйти в меню. H — скрыть подсказку.', 35000],
  ];
  for (const [t, delay] of hints) timers.push(setTimeout(() => hud.hint(t, 7000), delay));
}

// ---------- пауза / возрождение / выход ----------
function setPaused(p) {
  if (!started) return;
  paused = p;
  controls.enabled = !p;
  if (orbit) orbit.enabled = !p && viewMode === 'free';
  hud.showPause(p);
  if (audio.ctx) (p ? audio.ctx.suspend?.() : audio.ctx.resume?.());
}

function respawn() {
  const near = world.road.nearest(vehicle.pos.x, vehicle.pos.z);
  vehicle.placeOnIndex(near.i, 0);
  trails.reset();
  vehicle._hitPrev = false;
  vehicle._stuckPrev = false;
  hud.status('respawn', 'возрождение на дороге', true);
  setPaused(false);
}

function quitToMenu() {
  started = false;
  paused = false;
  controls.enabled = false;
  for (const t of timers) clearTimeout(t);
  timers = [];
  hud.showPause(false);
  hud.clearHints();
  vehicle.placeOnIndex(world.spawnIndex, 0);
  trails.reset();
  hud.showMenu();
}

// ---------- клавиши ----------
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyH' && !e.repeat && hud) { hud.toggleHint(); return; }
  if (e.code === 'Escape') {
    if (!e.repeat && started) setPaused(!paused);
    return;
  }
  if (!started || paused) return;
  switch (e.code) {
    case 'KeyV':
      viewMode = VIEW_ORDER[(VIEW_ORDER.indexOf(viewMode) + 1) % VIEW_ORDER.length];
      hud.status('view', VIEW_NAMES[viewMode], true);
      audio.click(1200, 0.05, 0.1);
      break;
    case 'KeyX': {
      vehicle.wiperMode = (vehicle.wiperMode + 1) % 3;
      hud.status('wiper', `дворники: ${['выкл', 'медл.', 'быстро'][vehicle.wiperMode]}`);
      audio.click(900, 0.04, 0.1);
      break;
    }
    case 'KeyC':
      vehicle.heaterOn = !vehicle.heaterOn;
      hud.status('heat', `печка: ${vehicle.heaterOn ? 'вкл — стекло греется' : 'выкл'}`);
      audio.click(700, 0.06, 0.12);
      break;
    case 'KeyL':
      vehicle.roofOn = !vehicle.roofOn;
      if (!vehicle.roofOn && !vehicle.lightsOn) vehicle.lightsOn = true;
      hud.status('light', vehicle.roofOn ? 'допсвет на крыше: вкл' : 'допсвет: выкл', true);
      audio.click(1500, 0.03, 0.1);
      break;
    case 'KeyR':
      audio.cycleStation();
      hud.status('radio', `радио: ${['помехи', 'ло-фай', 'coldwave'][audio.station]}`);
      break;
    case 'KeyF':
      vehicle.driveMode = (vehicle.driveMode + 1) % 3;
      hud.status('drive', `привод: ${['задний', 'полный', 'полный + блокировка'][vehicle.driveMode]}`, true);
      audio.click(600, 0.07, 0.12);
      break;
    case 'KeyG':
      vehicle.lowRange = !vehicle.lowRange;
      hud.status('low', `пониженный ряд: ${vehicle.lowRange ? 'вкл' : 'выкл'}`, true);
      audio.click(500, 0.08, 0.12);
      break;
    case 'Tab': {
      const order = ['abs-esc', 'abs', 'off'];
      vehicle.assistMode = order[(order.indexOf(vehicle.assistMode) + 1) % 3];
      hud.status('assist', `помощь: ${{
        'abs-esc': 'ABS + стабилизация', abs: 'только ABS', off: 'всё выкл',
      }[vehicle.assistMode]}`, true);
      audio.click(1000, 0.05, 0.1);
      break;
    }
    case 'KeyM':
      minimap.toggle();
      break;
    case 'KeyT':
      vehicle.autoMode = !vehicle.autoMode;
      hud.status('gear', `КПП: ${vehicle.autoMode ? 'автомат' : 'ручная'}`);
      break;
    case 'KeyQ':
      vehicle.lightsOn = !vehicle.lightsOn;
      hud.status('light', `ближний свет: ${vehicle.lightsOn ? 'вкл' : 'выкл'}`);
      audio.click(1400, 0.03, 0.1);
      break;
  }
});

// ---------- камеры ----------
function placeInteriorCamera() {
  // камера — ребёнок корпуса: локальный +Z машины это «вперёд»,
  // а камера three.js смотрит в −Z — разворачиваем на π
  camera.position.set(-0.36, EYE_Y, 0.12);
  camera.rotation.set(-0.06, Math.PI, 0);
  camera.fov = CAM.fovInterior;
  camera.updateProjectionMatrix();
}

// глаза водителя: ~1.2 м над землёй (центр корпуса 0.54 м над землёй)
const EYE_Y = 0.70;
const camState = { mode: null };   // null → первый кадр привяжет камеру к салону
const _up = new THREE.Vector3(0, 0.9, 0);
const _fwd = new THREE.Vector3();

// переносим камеру между корпусом (салон) и сценой, сохраняя её мировую позицию
function attachCamera(toBody) {
  if (toBody) vehicle.bodyGroup.attach(camera);
  else scene.attach(camera);
}

function updateCamera(dt) {
  if (viewMode === 'interior') {
    if (camState.mode !== 'interior') {
      attachCamera(true);
      placeInteriorCamera();
      camState.mode = 'interior';
    }
    orbit.enabled = false;
    // взгляд чуть вперёд по движению
    camera.rotation.set(-0.06, Math.PI, 0);
    camera.fov = damp(camera.fov, CAM.fovInterior, 6, dt);
    camera.updateProjectionMatrix();
    return;
  }

  const prev = camState.mode;
  if (prev === 'interior') attachCamera(false);
  _fwd.set(Math.sin(vehicle.yaw), 0, Math.cos(vehicle.yaw));

  if (viewMode === 'chase') {
    if (prev !== 'chase') {
      // сброс chase-позиции, чтобы не было рывка
      chasePos.copy(vehicle.pos).addScaledVector(_fwd, -CAM.chaseDist);
      chasePos.y = vehicle.pos.y + CAM.chaseHeight;
      // взгляд сразу на машину, без догоняющего сглаживания от нуля
      chaseLook.set(vehicle.pos.x + _fwd.x * CAM.chaseLookAhead, vehicle.pos.y + 0.4, vehicle.pos.z + _fwd.z * CAM.chaseLookAhead);
    }
    camState.mode = 'chase';
    orbit.enabled = false;
    const target = new THREE.Vector3()
      .copy(vehicle.pos)
      .addScaledVector(_fwd, -CAM.chaseDist * (1 + vehicle.speed * 0.02))
      .add(new THREE.Vector3(0, CAM.chaseHeight + vehicle.speed * 0.015, 0));
    // не проваливаемся под землю
    const gh = world.road.heightAt(target.x, target.z);
    target.y = Math.max(target.y, gh + 0.9);
    chasePos.x = damp(chasePos.x, target.x, CAM.chaseLag, dt);
    chasePos.y = damp(chasePos.y, target.y, CAM.chaseLag * 0.7, dt);
    chasePos.z = damp(chasePos.z, target.z, CAM.chaseLag, dt);
    camera.position.copy(chasePos);
    chaseLook.x = damp(chaseLook.x, vehicle.pos.x + _fwd.x * CAM.chaseLookAhead, 7, dt);
    chaseLook.y = damp(chaseLook.y, vehicle.pos.y + 0.4, 7, dt);
    chaseLook.z = damp(chaseLook.z, vehicle.pos.z + _fwd.z * CAM.chaseLookAhead, 7, dt);
    camera.lookAt(chaseLook);
    camera.fov = damp(camera.fov, CAM.fovChase + vehicle.speed * 0.25, 5, dt);
    camera.updateProjectionMatrix();
    return;
  }

  // свободная камера: цель следует за машиной, мышь крутит и приближает
  if (prev !== 'free') {
    camState.mode = 'free';
    orbit.target.copy(vehicle.pos).add(_up);
    camera.position.copy(orbit.target).addScaledVector(_fwd, -7).add(new THREE.Vector3(0, 2.6, 0));
    camera.lookAt(orbit.target);
    orbit.enabled = !paused;
  }
  orbit.target.lerp(_moveTarget.copy(vehicle.pos).add(_up), 1 - Math.exp(-dt * 8));
  orbit.update();
  camera.fov = damp(camera.fov, CAM.fovChase, 5, dt);
  camera.updateProjectionMatrix();
}
const _moveTarget = new THREE.Vector3();

// ---------- цикл ----------
let last = performance.now();
let time = 0;
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (!paused) time += dt;

  controls.update(dt);
  if (started && !paused) {
    Object.assign(vehicle.input, {
      throttle: controls.state.throttle,
      brake: controls.state.brake,
      steer: controls.state.steer,
      handbrake: controls.state.handbrake,
      gearUp: controls.state.gearUp,
      gearDown: controls.state.gearDown,
    });
    vehicle.update(dt);
    snow.emitFromWheels(vehicle);

    // колея: четыре колеса → ленты следов на снегу
    for (let i = 0; i < 4; i++) {
      const w = vehicle.wheels[i];
      if (!w || !w.surf || w.Fz < 120) continue;
      trails.wheel(i, w.contact.x, w.contact.z, TRACK_OF[w.surf.type] || 'packed', w.surf.depth);
    }

    // звук
    audio.update(dt, vehicle);
    if (vehicle.hitBarrier > 0.8 && !vehicle._hitPrev) audio.thud(0.5);
    vehicle._hitPrev = vehicle.hitBarrier > 0.8;

    // увязание — подсказка
    if (vehicle.stuckHint && !vehicle._stuckPrev) {
      hud.hint('Вы увязли в снегу: покачайтесь — тормоз до остановки, затем газ в другую сторону (S потом W).', 9000);
    }
    vehicle._stuckPrev = vehicle.stuckHint;
  }

  // тени луны следуют за машиной (карта теней ограничена областью вокруг неё)
  if (vehicle) {
    lights.moon.target.position.copy(vehicle.pos);
    lights.moon.position.copy(vehicle.pos).add(_moonPos);
  }

  updateCamera(dt);
  interior?.update(dt, time, vehicle, { audio });
  // салонные детали (дворники, приборы, изморозь) — только из салона;
  // снаружи они давали чёрные прямоугольники над крышей
  if (interior) interior.g.visible = viewMode === 'interior';
  world.update(dt, time);
  snow.update(dt, time, camera, vehicle);
  minimap?.update(vehicle);

  // снег: время, блики от луны и фар
  camera.updateMatrixWorld();
  snowMats.setTime(time);
  if (vehicle) {
    // свет фар — назад к машине (направление к источнику от снега)
    _headDir.set(-Math.sin(vehicle.yaw), 0.35, -Math.cos(vehicle.yaw)).normalize();
    snowMats.updateLightDirs(camera, MOON_DIR, _headDir);
    snowMats.setSparkleBoost(!!vehicle.lightsOn);
  }

  hud?.update();
  controls.endFrame();

  effects.update(dt, time, 1.15);   // нейтральная экспозиция, мягко сглаживается
  effects.render();
}

// ---------- ресайз ----------
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  effects?.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
});

boot().catch((err) => {
  console.error(err);
  document.querySelector('#loading span').textContent = 'ОШИБКА: ' + err.message;
});
