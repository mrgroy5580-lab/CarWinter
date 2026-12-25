// ============================================================================
// Пост-обработка: мягкий блум (без пересвета снега), холодная тонировка
// теней / тёплые средние тона, плёночное зерно, лёгкая хром. аберрация,
// виньетка. Auto-exposure имитируется сглаживанием яркости сцены.
// ============================================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uExposure: { value: 1.0 },
    uVignette: { value: 0.42 },
    uGrain: { value: 0.06 },
    uAberration: { value: 0.0016 },
    uShadowsTint: { value: new THREE.Color(0.62, 0.74, 0.95) },  // холодный синий
    uMidsTint: { value: new THREE.Color(1.06, 0.98, 0.86) },     // тёплый
    uBloomProtect: { value: 0.85 },   // порог защиты снега от пересвета
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uExposure, uVignette, uGrain, uAberration, uBloomProtect;
    uniform vec3 uShadowsTint, uMidsTint;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
    void main(){
      // хроматическая аберрация — радиальная, к краям сильнее
      vec2 d = vUv - 0.5;
      float r2 = dot(d,d);
      vec2 off = d * uAberration * (1.0 + r2*3.0);
      float cr = texture2D(tDiffuse, vUv + off).r;
      float cg = texture2D(tDiffuse, vUv).g;
      float cb = texture2D(tDiffuse, vUv - off).b;
      vec3 col = vec3(cr, cg, cb);

      col *= uExposure;

      // защита снега: если пиксель близок к белому — слегка прижимаем,
      // чтобы блум не выжигал деталь
      float lum = dot(col, vec3(0.299,0.587,0.114));
      float wht = smoothstep(uBloomProtect, 1.0, lum);
      col = mix(col, col * mix(vec3(1.0), vec3(0.92,0.95,1.0), wht), wht*0.6);

      // тонировка: холодные тени, тёплые средние тона (имитация LUT)
      float shadows = 1.0 - smoothstep(0.0, 0.45, lum);
      float mids = smoothstep(0.15, 0.55, lum) * (1.0 - smoothstep(0.55, 0.95, lum));
      col *= mix(vec3(1.0), uShadowsTint, shadows * 0.55);
      col *= mix(vec3(1.0), uMidsTint, mids * 0.30);

      // виньетка
      float vig = smoothstep(0.85, 0.2, r2 * 2.0);
      col *= mix(1.0 - uVignette, 1.0, vig);

      // плёночное зерно
      float g = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 57.0) - 0.5;
      col += g * uGrain;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export class Effects {
  constructor(renderer, scene, camera, { width = 1280, height = 720 } = {}) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer);
    this.composer.setSize(width, height);
    this.composer.setPixelRatio(renderer.getPixelRatio());

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // мягкий блум с низким порогом и скромной силой
    this.bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.55, 0.75, 0.18);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    this._avgLum = 0.5;
    this.pause = false;
  }

  setCamera(cam) { this.renderPass.camera = cam; }
  setSize(w, h, pr) {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.bloom.setSize(w, h);
  }

  // exposureTarget — примерная яркость сцены (для auto-exposure)
  update(dt, time, exposureTarget = 1.0) {
    this.grade.uniforms.uTime.value = time;
    // сглаживание экспозиции (медленный auto-exposure)
    this._avgLum += (exposureTarget - this._avgLum) * Math.min(1, dt * 0.8);
    // ночь тёмная => чуть приподнимаем; снег белый => не пересвечиваем
    const target = THREE.MathUtils.clamp(1.15 / Math.max(this._avgLum, 0.35), 0.7, 1.9);
    this.grade.uniforms.uExposure.value += (target - this.grade.uniforms.uExposure.value) * Math.min(1, dt * 1.5);
  }

  render() {
    if (this.pause) return;
    this.composer.render();
  }
}
