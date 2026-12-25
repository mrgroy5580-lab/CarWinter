// ============================================================================
// Облегчение ассетов для браузера. Запуск: `npm run assets`.
//
// Почему: RoadSign.gltf — 17.6 МБ и 96 текстур по 1024²/2048² (≈1 ГБ
// несжатых пикселей). Браузер декодирует всё это при загрузке — на слабой
// машине шаг «Знаки и валуны» висит минутами. Здесь мы:
//   1. оставляем только нужные знаки (те же сборки, что находит SignLibrary);
//   2. уменьшаем текстуры до 512 px (знаки видны с 20–40 м, больше не нужно);
//   3. пересохраняем снег (4096 → 2048) и валуны (1024 → 512).
// Исходники в public/assets/{signs,snow,rocks} не трогаются. Результат —
// public/assets/lite/ (этот каталог коммитится, скрипт нужен только при
// смене исходников).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'public/assets');
const OUT = path.join(ROOT, 'public/assets/lite');

// знаки, которые использует мир (world.js) + несколько запасных для проверки
const SIGNS = [
  'Stop', 'SL60', 'Give_way_thai', 'Turn_left', 'SL40', 'Roundabout',
  'SL30', 'SL50', 'No_entry', 'Give_way_to_oncoming_vehicles', 'One_way', 'Turn_right',
];
const TEX_MAX = 512;
const PRUNE_TYPES = [
  PropertyType.MESH, PropertyType.PRIMITIVE, PropertyType.MATERIAL, PropertyType.TEXTURE,
  PropertyType.ACCESSOR, PropertyType.BUFFER,
];

// категории-контейнеры — то же, что в src/assets.js (CATEGORY)
const CATEGORY = new Set([
  'RootNode', 'Circle_signs', 'Square_signs', 'Triangle_signs',
  'Indications', 'Forbidden', 'Speed_limit', 'Stop_signs', 'Indicative',
  'Sketchfab_model', '80cdbafeb8d74f5181727053cc9962f4.fbx',
  'Editeur_Cinema_4D', 'Cinema_4D',
]);

const io = new NodeIO();
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- resize
async function shrinkTexture(tex, { max = TEX_MAX, keepJpeg = true } = {}) {
  const img = tex.getImage();
  if (!img) return;
  const mime = tex.getMimeType();
  const pipeline = sharp(Buffer.from(img)).resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
  let out, outMime;
  if (mime === 'image/jpeg' && keepJpeg) {
    out = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer(); outMime = 'image/jpeg';
  } else {
    out = await pipeline.png({ compressionLevel: 9 }).toBuffer(); outMime = 'image/png';
  }
  tex.setImage(new Uint8Array(out)).setMimeType(outMime);
}

// ---------------------------------------------------------------- знаки
// Сборка знака = самый высокий узел, в поддереве которого нет других лиц-знаков
// (только материал этого знака + его стойка). Тот же критерий в src/assets.js.
const POLE_MATS = new Set(['Pole', 'Support', 'Fixation']);

function findAssemblies(doc) {
  const root = doc.getRoot();
  const all = root.listNodes();
  const parent = new Map();
  for (const n of all) for (const c of n.listChildren()) parent.set(c, n);
  const memo = new Map();
  const faces = (n) => {
    if (memo.has(n)) return memo.get(n);
    const s = new Set();
    const m = n.getMesh();
    if (m) for (const p of m.listPrimitives()) {
      const mn = p.getMaterial()?.getName();
      if (mn && !POLE_MATS.has(mn)) s.add(mn);
    }
    for (const c of n.listChildren()) for (const x of faces(c)) s.add(x);
    memo.set(n, s);
    return s;
  };
  const best = new Map();
  for (const n of all) {
    const m = n.getMesh();
    if (!m) continue;
    for (const p of m.listPrimitives()) {
      const M = p.getMaterial()?.getName();
      if (!M || POLE_MATS.has(M) || best.has(M)) continue;
      let b = n, a = n;
      while (parent.has(a) && !CATEGORY.has(parent.get(a).getName())) {
        const q = parent.get(a);
        const f = faces(q);
        if (f.size === 1 && f.has(M)) { b = q; a = q; } else break;
      }
      best.set(M, b);
    }
  }
  return { best, parent };
}

// оставляем только выбранные сборки, остальное удаляем из документа
function keepSignsOnly(doc, wanted) {
  const { best, parent } = findAssemblies(doc);
  const root = doc.getRoot();
  const scene = root.listScenes()[0];
  const all = root.listNodes();
  const keep = new Set([...wanted].map((w) => best.get(w)).filter(Boolean));
  const inKeep = new Set();
  const mark = (n) => { inKeep.add(n); for (const c of n.listChildren()) mark(c); };
  for (const a of keep) mark(a);

  // ветки, ведущие к сборкам, остаются; прочее отрезаем
  const hasKeep = (n) => inKeep.has(n) || n.listChildren().some(hasKeep);
  const cut = (n) => {
    for (const c of n.listChildren()) {
      if (inKeep.has(c)) continue;
      if (hasKeep(c)) cut(c);
      else n.removeChild(c);
    }
  };
  for (const r of scene.listChildren()) if (hasKeep(r)) cut(r); else scene.removeChild(r);

  // отрезанные узлы остаются в документе — удаляем, иначе они попадут в файл
  const reach = new Set();
  const walk = (n) => { reach.add(n); for (const c of n.listChildren()) walk(c); };
  for (const r of scene.listChildren()) walk(r);
  for (const n of all) if (!reach.has(n)) n.dispose();
  const usedMeshes = new Set([...reach].map((n) => n.getMesh()).filter(Boolean));
  for (const m of root.listMeshes()) if (!usedMeshes.has(m)) m.dispose();
  void parent;
  if (process.env.DEBUG_ASSETS) console.log('reach', reach.size, 'meshes', new Set([...reach].map((n) => n.getMesh()).filter(Boolean)).size, 'keep', [...keep].map((n) => n.getName() + '[' + inKeep.size + ']').join(' '));
  return [...keep].map((n) => n.getName());
}

async function buildSigns() {
  const doc = await io.read(path.join(SRC, 'signs/RoadSign.gltf'));
  const kept = keepSignsOnly(doc, new Set(SIGNS));
  // явные типы: дефолтный prune не чистит меши/материалы/текстуры/аксессоры
  await doc.transform(prune({ propertyTypes: PRUNE_TYPES }));
  for (const t of doc.getRoot().listTextures()) await shrinkTexture(t);
  const file = path.join(OUT, 'road_signs.glb');
  await io.write(file, doc);
  console.log(`signs: ${kept.length} сборок → ${path.relative(ROOT, file)} ${(fs.statSync(file).size / 1048576).toFixed(2)} МБ`);
}

// ---------------------------------------------------------------- снег
async function buildSnow() {
  // SnowMaterial1: albedo (jpeg 4096) и metallicRoughness (png 4096, 19 МБ)
  const jobs = [
    ['textures/initialShadingGroup_baseColor.jpeg', 'snow_base.jpg', 'jpeg'],
    ['textures/initialShadingGroup_metallicRoughness.png', 'snow_mr.jpg', 'jpeg'],
    ['textures/initialShadingGroup_normal.png', 'snow_normal.png', 'png'],
  ];
  for (const [src, dst, fmt] of jobs) {
    const img = sharp(path.join(SRC, 'snow', src)).resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });
    if (fmt === 'jpeg') await img.jpeg({ quality: 90, mozjpeg: true }).toFile(path.join(OUT, dst));
    else await img.png({ compressionLevel: 9 }).toFile(path.join(OUT, dst));
    console.log(`snow: ${dst} ${(fs.statSync(path.join(OUT, dst)).size / 1048576).toFixed(2)} МБ`);
  }
}

// ---------------------------------------------------------------- валуны
async function buildRocks() {
  const doc = await io.read(path.join(SRC, 'rocks/snow_and_rocks_material.glb'));
  for (const t of doc.getRoot().listTextures()) await shrinkTexture(t, { max: 512, keepJpeg: true });
  const file = path.join(OUT, 'rocks.glb');
  await io.write(file, doc);
  console.log(`rocks: ${path.relative(ROOT, file)} ${(fs.statSync(file).size / 1048576).toFixed(2)} МБ`);
}

await buildSigns();
await buildSnow();
await buildRocks();
