// ============================================================================
// Снегопад и снежная пыль из-под колёс.
// - хлопья: мягкие круглые точки; плотность и ветер меняются циклом погоды
//   (от редкой позёмки до сильного снегопада и обратно);
// - пыль из-под колёс: мягкие облака разного размера, растут и тают.
// ============================================================================

import * as THREE from 'three';
import { WORLD } from './config.js';

const SPRAY_N = 900;

export class Snow {
  constructor(scene) {
    this.scene = scene;
    this.density = 0.5;
    const N = WORLD.snowFall;
    this.box = { x: 70, y: 34, z: 70 };
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box.x;
      pos[i * 3 + 1] = Math.random() * this.box.y;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box.z;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector3() },
        uSize: { value: 90.0 },
        uPixelRatio: { value: Math.min(devicePixelRatio, 2) },
        uDensity: { value: 0.5 },
        uWind: { value: 0.8 },
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uSize, uPixelRatio, uDensity, uWind;
        uniform vec3 uCenter;
        varying float vA;
        void main() {
          vec3 p = position;
          // падение и ветер растут вместе с плотностью снегопада
          float fall = (1.2 + aSeed * 2.0) * (0.75 + 0.6 * uDensity);
          p.y = mod(p.y - uTime * fall, 34.0);
          p.x += sin(uTime * (0.4 + aSeed) + aSeed * 40.0) * 1.6 + uTime * uWind;
          p.z += cos(uTime * (0.35 + aSeed * 0.7) + aSeed * 17.0) * 1.4;
          // центрируем коробку на камере
          vec3 rel = p - uCenter;
          rel.x = mod(rel.x + 35.0, 70.0) - 35.0;
          rel.z = mod(rel.z + 35.0, 70.0) - 35.0;
          vec3 world = vec3(uCenter.x + rel.x, p.y, uCenter.z + rel.z);
          vec4 mv = viewMatrix * vec4(world, 1.0);
          float dist = -mv.z;
          gl_PointSize = uSize * (0.35 + aSeed * 0.85) * uPixelRatio * (0.8 + 0.4 * uDensity) / max(dist, 1.0);
          // редкие хлопья гаснут (aSeed выше плотности не рисуется)
          float on = step(aSeed, uDensity);
          vA = on * smoothstep(60.0, 6.0, dist) * (0.35 + aSeed * 0.65);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          float a = smoothstep(0.5, 0.12, d) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.92, 0.95, 1.0, a * 0.85);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.mat = mat;
    this.geo = geo;

    // --- пыль из-под колёс: мягкие облака (круглая текстура в шейдере) ---
    const spos = new Float32Array(SPRAY_N * 3);
    const ssize = new Float32Array(SPRAY_N);
    const slife = new Float32Array(SPRAY_N);     // 0..1, 1 — только что родилась
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(spos, 3));
    sgeo.setAttribute('aSize', new THREE.BufferAttribute(ssize, 1));
    sgeo.setAttribute('aLife', new THREE.BufferAttribute(slife, 1));
    this.sprayN = SPRAY_N;
    this.sprayVel = new Float32Array(SPRAY_N * 3);
    this.sprayLife = new Float32Array(SPRAY_N);
    this.sprayMax = new Float32Array(SPRAY_N);
    this.sprayGrow = new Float32Array(SPRAY_N);
    this.sprayHead = 0;
    const smat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uProj: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aLife;
        uniform float uProj;
        varying float vLife;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = max(-mv.z, 0.5);
          // размер в мире → пиксели; облака растут со временем жизни
          gl_PointSize = aSize * uProj / dist * (0.6 + 0.4 * (1.0 - aLife));
          vLife = aLife;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          float soft = smoothstep(0.5, 0.0, d);
          float a = soft * soft * vLife * 0.55;
          if (a < 0.005) discard;
          gl_FragColor = vec4(0.9, 0.94, 1.0, a);
        }`,
    });
    this.spray = new THREE.Points(sgeo, smat);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);
    this.sprayMat = smat;
  }

  // size — радиус облака в метрах; life — секунды; grow — рост размера за жизнь
  spawnSpray(pos, vel, life = 0.7, size = 0.35, grow = 1.5) {
    const i = this.sprayHead;
    this.sprayHead = (this.sprayHead + 1) % this.sprayN;
    const arr = this.spray.geometry.attributes.position.array;
    arr[i * 3] = pos.x; arr[i * 3 + 1] = pos.y; arr[i * 3 + 2] = pos.z;
    this.sprayVel[i * 3] = vel.x;
    this.sprayVel[i * 3 + 1] = vel.y;
    this.sprayVel[i * 3 + 2] = vel.z;
    this.sprayLife[i] = life;
    this.sprayMax[i] = life;
    this.sprayGrow[i] = grow;
    this.spray.geometry.attributes.aSize.array[i] = size;
  }

  update(dt, time, camera, vehicle) {
    // цикл погоды: от редкой позёмки до сильного снегопада и обратно
    const cyc = 0.5 + 0.5 * Math.sin(time * 0.045) * 0.7 + 0.3 * Math.sin(time * 0.17 + 2.0);
    this.density = THREE.MathUtils.clamp(0.22 + 0.78 * cyc, 0.12, 1.0);
    this.mat.uniforms.uDensity.value = this.density;
    this.mat.uniforms.uWind.value = 0.4 + 1.6 * this.density;
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uCenter.value.copy(camera.position);
    this.sprayMat.uniforms.uProj.value = (window.innerHeight * this.mat.uniforms.uPixelRatio.value) /
      (2 * Math.tan((camera.fov * Math.PI) / 360));

    // облака пыли
    const pa = this.spray.geometry.attributes.position.array;
    const la = this.spray.geometry.attributes.aLife.array;
    const sa = this.spray.geometry.attributes.aSize.array;
    for (let i = 0; i < this.sprayN; i++) {
      if (this.sprayLife[i] <= 0) { la[i] = 0; pa[i * 3 + 1] = -999; continue; }
      this.sprayLife[i] -= dt;
      const k = Math.max(0, this.sprayLife[i] / this.sprayMax[i]);
      la[i] = k;
      // лёгкое замедление в воздухе, облако медленно расширяется
      this.sprayVel[i * 3] *= 1 - 1.8 * dt;
      this.sprayVel[i * 3 + 2] *= 1 - 1.8 * dt;
      this.sprayVel[i * 3 + 1] -= 3.2 * dt;
      pa[i * 3] += this.sprayVel[i * 3] * dt;
      pa[i * 3 + 1] = Math.max(pa[i * 3 + 1] + this.sprayVel[i * 3 + 1] * dt, vehicle.pos.y - 0.6);
      pa[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
      sa[i] += (this.sprayGrow[i] * dt) * (1 - k) * 0.5;
    }
    this.spray.geometry.attributes.position.needsUpdate = true;
    this.spray.geometry.attributes.aLife.needsUpdate = true;
    this.spray.geometry.attributes.aSize.needsUpdate = true;
  }

  // вызывать из main при движении/пробуксовке
  emitFromWheels(vehicle) {
    const spin = vehicle.wheels.reduce((s, w) => s + Math.abs(w.omega), 0) / 4;
    const speed = vehicle.speed;
    const active = (speed > 4 || spin > 8) && vehicle.sink < 0.9;
    if (!active) return;
    const back = { x: -Math.sin(vehicle.yaw), z: -Math.cos(vehicle.yaw) };
    // больше пыли при газе и пробуксовке
    const rate = Math.min(1, speed / 14) * 0.6 + Math.min(1, spin / 18) * 0.5;
    for (const w of vehicle.wheels) {
      if (Math.random() > rate) continue;
      const wx = vehicle.pos.x + w.x * Math.cos(vehicle.yaw) - w.z * Math.sin(vehicle.yaw);
      const wz = vehicle.pos.z + -w.x * Math.sin(vehicle.yaw) + w.z * Math.cos(vehicle.yaw);
      const p = new THREE.Vector3(
        wx + back.x * 0.5,
        vehicle.pos.y - 0.5,
        wz + back.z * 0.5
      );
      const v = new THREE.Vector3(
        back.x * (1.2 + Math.random() * 3.0) + (Math.random() - 0.5) * 1.6,
        0.8 + Math.random() * 1.8,
        back.z * (1.2 + Math.random() * 3.0) + (Math.random() - 0.5) * 1.6
      );
      const size = 0.25 + Math.random() * 0.35 + Math.min(0.5, spin * 0.02);
      this.spawnSpray(p, v, 0.7 + Math.random() * 0.7, size, 1.2 + Math.random() * 1.2);
    }
  }
}
