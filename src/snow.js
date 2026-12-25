// ============================================================================
// Снег: падающие хлопья вокруг камеры + брызги из-под колёс.
// ============================================================================

import * as THREE from 'three';
import { WORLD } from './config.js';

export class Snow {
  constructor(scene) {
    this.scene = scene;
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
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uSize, uPixelRatio;
        uniform vec3 uCenter;
        varying float vA;
        void main() {
          vec3 p = position;
          // падение + ветер + мерцание
          float fall = 1.6 + aSeed * 2.2;
          p.y = mod(p.y - uTime * fall, 34.0);
          p.x += sin(uTime * (0.4 + aSeed) + aSeed * 40.0) * 1.6 + uTime * 0.7;
          p.z += cos(uTime * (0.35 + aSeed * 0.7) + aSeed * 17.0) * 1.4;
          // центрируем коробку на камере
          vec3 rel = p - uCenter;
          rel.x = mod(rel.x + 35.0, 70.0) - 35.0;
          rel.z = mod(rel.z + 35.0, 70.0) - 35.0;
          vec3 world = vec3(uCenter.x + rel.x, p.y, uCenter.z + rel.z);
          vec4 mv = viewMatrix * vec4(world, 1.0);
          float dist = -mv.z;
          gl_PointSize = uSize * (0.35 + aSeed * 0.85) * uPixelRatio / max(dist, 1.0);
          vA = smoothstep(60.0, 6.0, dist) * (0.35 + aSeed * 0.65);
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

    // --- брызги из-под колёс ---
    this.sprayN = 320;
    const spos = new Float32Array(this.sprayN * 3);
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(spos, 3));
    this.sprayVel = new Float32Array(this.sprayN * 3);
    this.sprayLife = new Float32Array(this.sprayN);
    this.sprayHead = 0;
    const smat = new THREE.PointsMaterial({
      color: 0xe8eef6, size: 0.28, transparent: true, opacity: 0.5,
      depthWrite: false, sizeAttenuation: true,
    });
    this.spray = new THREE.Points(sgeo, smat);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);
  }

  spawnSpray(pos, vel, life = 0.7) {
    const i = this.sprayHead;
    this.sprayHead = (this.sprayHead + 1) % this.sprayN;
    const a = this.geo === null ? null : null;
    const arr = this.spray.geometry.attributes.position.array;
    arr[i * 3] = pos.x; arr[i * 3 + 1] = pos.y; arr[i * 3 + 2] = pos.z;
    this.sprayVel[i * 3] = vel.x;
    this.sprayVel[i * 3 + 1] = vel.y;
    this.sprayVel[i * 3 + 2] = vel.z;
    this.sprayLife[i] = life;
  }

  update(dt, time, camera, vehicle) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uCenter.value.copy(camera.position);

    // брызги
    const arr = this.spray.geometry.attributes.position.array;
    for (let i = 0; i < this.sprayN; i++) {
      if (this.sprayLife[i] <= 0) { arr[i * 3 + 1] = -999; continue; }
      this.sprayLife[i] -= dt;
      this.sprayVel[i * 3 + 1] -= 5.5 * dt;
      arr[i * 3] += this.sprayVel[i * 3] * dt;
      arr[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
      arr[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
    }
    this.spray.geometry.attributes.position.needsUpdate = true;
  }

  // вызывать из main при движении/пробуксовке
  emitFromWheels(vehicle) {
    const spin = vehicle.wheels.reduce((s, w) => s + Math.abs(w.omega), 0) / 4;
    const active = (vehicle.speed > 7 || spin > 9) && vehicle.sink < 0.9;
    if (!active) return;
    const back = {
      x: -Math.sin(vehicle.yaw), z: -Math.cos(vehicle.yaw),
    };
    for (const w of vehicle.wheels) {
      if (Math.random() > (spin > 8 ? 0.7 : 0.35)) continue;
      const wx = vehicle.pos.x + w.x * Math.cos(vehicle.yaw) - w.z * Math.sin(vehicle.yaw);
      const wz = vehicle.pos.z + -w.x * Math.sin(vehicle.yaw) + w.z * Math.cos(vehicle.yaw);
      const p = new THREE.Vector3(
        wx + back.x * 0.4,
        vehicle.pos.y - 0.52,
        wz + back.z * 0.4
      );
      const v = new THREE.Vector3(
        back.x * (2 + Math.random() * 4) + (Math.random() - 0.5) * 2,
        1 + Math.random() * 2.5,
        back.z * (2 + Math.random() * 4) + (Math.random() - 0.5) * 2
      );
      this.spawnSpray(p, v, 0.5 + Math.random() * 0.5);
    }
  }
}
