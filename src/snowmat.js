// ============================================================================
// Материал снега: текстуры SnowMaterial1 (albedo/roughness/normal), искры
// под светом, лёгкое голубоватое подповерхностное рассеивание, глянцевая
// укатанная колея (маска aRoad в вершинных данных).
// ============================================================================

import * as THREE from 'three';
import { PATHS, loadTexture } from './assets.js';

const GLSL_COMMON = /* glsl */ `
  uniform sampler2D uSnowMap;
  uniform sampler2D uSnowMR;
  uniform float uTexBoost;
  uniform float uTime;
  uniform float uSparkle;
  uniform float uSparkle2;
  uniform vec3 uLightDir1;   // направление света (view space)
  uniform vec3 uLightDir2;
  uniform vec3 uSSSColor;
  uniform float uSSS;
  varying vec3 vSnowW;
  varying float vRoadM;
  float sw_hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
`;

function makeSnowUniforms() {
  return {
    uSnowMap: { value: loadTexture(PATHS.snow.base, { repeat: 1 }) },
    uSnowMR: { value: loadTexture(PATHS.snow.mr, { repeat: 1, srgb: false }) },
    uTexBoost: { value: 1.0 },
    uTime: { value: 0 },
    uSparkle: { value: 0.55 },
    uSparkle2: { value: 0.0 },
    uLightDir1: { value: new THREE.Vector3(0.3, 0.8, 0.4) },
    uLightDir2: { value: new THREE.Vector3(0.0, 0.4, 1.0) },
    uSSSColor: { value: new THREE.Color(0x7fa8d8) },
    uSSS: { value: 0.16 },
  };
}

// Фабрика материалов снега: один общий набор текстур, свой тайлинг на меш.
export class SnowMaterials {
  constructor() {
    this.uniforms = makeSnowUniforms();
    this.normalTex = loadTexture(PATHS.snow.normal, { repeat: 1, srgb: false });
    this.list = [];
  }

  // variant: 'ground' (крупный тайл) | 'ribbon' (вдоль дороги)
  make({ uvScale = 1, uvAlong = false } = {}) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      vertexColors: true,
    });
    const uni = this.uniforms; // общий объект — время/свет синхронны
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uni);
      // локальный тайл текстур
      const rep = new THREE.Vector2(uvScale, uvScale);

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          attribute float aRoad;
          varying vec3 vSnowW;
          varying float vRoadM;
        `)
        .replace('#include <begin_vertex>', /* glsl */ `
          #include <begin_vertex>
          vSnowW = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vRoadM = aRoad;
        `);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
        ` + GLSL_COMMON + `
          uniform vec2 uTile;
        `)
        .replace('#include <map_fragment>', /* glsl */ `
          vec2 sUV = ${uvAlong ? 'vec2(vSnowW.x + vSnowW.z, vSnowW.x - vSnowW.z)' : 'vSnowW.xz'} * uTile;
          vec3 snowTex = texture2D(uSnowMap, sUV).rgb;
          float sLum = dot(snowTex, vec3(0.333));
          // детализация: яркость ± и лёгкий холодный оттенок
          diffuseColor.rgb *= mix(vec3(1.0), snowTex / max(sLum, 0.18), 0.35);
          diffuseColor.rgb *= (0.82 + 0.36 * sLum) * uTexBoost;
          // укатанная колея чуть темнее и холоднее
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.84, 0.95), vRoadM * 0.55);
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          #include <roughnessmap_fragment>
          vec2 mUV = sUV * 2.0;
          float mr = texture2D(uSnowMR, mUV).g;
          roughnessFactor = clamp(roughnessFactor * (0.85 + 0.4 * mr), 0.05, 1.0);
          // глянец укатанной колеи/льда — ловит красный свет стопов и фары
          float rut = smoothstep(0.35, 1.0, vRoadM);
          roughnessFactor = mix(roughnessFactor, 0.16 + 0.30 * mr, rut * 0.85);
        `)
        .replace('#include <normal_fragment_maps>', /* glsl */ `
          #include <normal_fragment_maps>
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          // --- искры снега (glitter) под прямым светом ---
          {
            vec3 V = normalize(vViewPosition);
            vec2 cell = floor(vSnowW.xz * 30.0);
            float hh = sw_hash(cell);
            if (hh > 0.965) {
              float tw = 0.55 + 0.45 * sin(uTime * 2.6 + hh * 61.0);
              vec3 H1 = normalize(V + uLightDir1);
              vec3 H2 = normalize(V + uLightDir2);
              float g = pow(max(dot(normal, H1), 0.0), 90.0) * uSparkle
                      + pow(max(dot(normal, H2), 0.0), 60.0) * uSparkle2;
              totalEmissiveRadiance += vec3(0.85, 0.92, 1.0) * g * tw * 4.0;
            }
          }
        `)
        .replace('#include <opaque_fragment>', /* glsl */ `
          #include <opaque_fragment>
          // --- лёгкий SSS: голубоватый ореол по краям сугробов ---
          {
            vec3 Vv = normalize(vViewPosition);
            float rim = pow(1.0 - abs(dot(normalize(normal), Vv)), 2.6);
            outgoingLight += uSSSColor * rim * uSSS;
          }
        `);
      shader.uniforms.uTile = { value: rep };
      mat.userData.shader = shader;
    };
    mat.customProgramCacheKey = () => 'snow-' + uvAlong + '-' + uvScale;
    this.list.push(mat);
    return mat;
  }

  setTime(t) { this.uniforms.uTime.value = t; }

  // направления света в view space — вызывать после установки камеры
  updateLightDirs(camera, moonDir, headDir) {
    const v = new THREE.Vector3();
    v.copy(moonDir).transformDirection(camera.matrixWorldInverse);
    this.uniforms.uLightDir1.value.copy(v);
    if (headDir) {
      v.copy(headDir).transformDirection(camera.matrixWorldInverse);
      this.uniforms.uLightDir2.value.copy(v);
    }
  }

  setSparkleBoost(on) {
    this.uniforms.uSparkle2.value = on ? 0.9 : 0.0;
  }
}
