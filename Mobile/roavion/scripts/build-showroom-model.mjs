// Builds assets/models/toyota-hilux.glb: the car (the file's default scene) plus
// the bolt-on part models the 3D showroom fits on it (a second scene, "parts").
//
// Each part is cut out of its source file, turned to the showroom's axes (+X the
// car's front, +Y up, +Z the car's right), kept in metres, moved so the middle of
// its footprint is at x = z = 0 and its bottom at y = 0, made lighter, and named
// `part_<key>` (no dots or colons: three.js strips those from node names). WHERE
// it sits on the car is the scene's job (PART_MODELS in scene.src.js, from the
// car's measured points), so a part can be refitted without rebuilding this file.
//
// The sources are the Sketchfab downloads credited in assets/models/CREDITS.md.
// They are not committed; download them (glTF → .glb) into one folder first.
//
//   npm i --prefix /tmp/gltf @gltf-transform/core@4 @gltf-transform/extensions@4 \
//     @gltf-transform/functions@4 meshoptimizer sharp
//   GLTF_TOOLS=/tmp/gltf/node_modules node scripts/build-showroom-model.mjs \
//     --car <optimised car .glb> --parts <folder of part .glb files> [--out assets/models/toyota-hilux.glb]
//
// --car is the car alone, made with the gltf-transform command in CREDITS.md.
// Passing a file this script already built also works: its old parts are replaced.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The parts. `keep` picks the source's meshes by node name (all when absent);
 * `turn` rotates in order ([axis, radians]); `mirrorZ` swaps the part's left and
 * right (applied first); `simplify` is the share of triangles to keep; `bend`
 * re-angles an upright section (see bendUpper).
 */
export const PARTS = [
  // Steel bull bar with a centre hoop and wings.
  { key: 'bumper', file: 'offroad_bumper.glb', turn: [['y', Math.PI / 2]], simplify: 0.3 },
  // One of four snorkels in the file: the pipe and its ram head. Built for the
  // other side of a car, so mirrored onto the Hilux's left. Its riser climbs at
  // 56°; the Hilux's A-pillar rakes back at 30°, so the riser is bent back (and in,
  // with the pillar's tumblehome) to lie along it, and the ram head turned back level.
  {
    key: 'snorkel',
    file: 'various_stainless_steel_snorkels.glb',
    keep: /^Object_[456]$/,
    mirrorZ: true,
    simplify: 0.45,
    bend: { at: [-0.2, 1.22, -1.2], top: [-0.68, 1.86, -1.12], blend: 0.14, back: 0.45, inward: 0.12, headBlend: 0.06 },
  },
  // The bed bars off the Ford Ranger model.
  { key: 'roll-bar', file: 'ford_ranger_offroad.glb', keep: /^rollcage\.001_rollcage\.004_0$/, turn: [['y', -Math.PI / 2]] },
  // LED light bar; its lamps face +Y in the source, turned to face forward.
  { key: 'led-bar', file: 'sunstrip_led_bar.glb', turn: [['y', Math.PI / 2], ['z', -Math.PI / 2]], simplify: 0.2 },
  // Bonnet scoop, mouth forward.
  { key: 'bonnet-scoop', file: 'car_hood_scoop.glb', turn: [['y', Math.PI / 2]] },
];

export const PARTS_SCENE = 'parts';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a × b for column-major 4×4 matrices (b is applied first). */
function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      for (let k = 0; k < 4; k += 1) out[col * 4 + row] += a[k * 4 + row] * b[col * 4 + k];
    }
  }
  return out;
}

const translation = ([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

function rotation(axis, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  // Column-major 4×4, as glTF stores matrices.
  if (axis === 'x') return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === 'y') return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  if (axis === 'z') return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  throw new Error(`unknown axis ${axis}`);
}

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Turns [x, y, z] about pivot [px, py, pz]: `inward` about X (up leans to +Z), then `back` about Z (up leans to −X, the car's rear). */
export function turnAbout([x, y, z], [px, py, pz], back, inward) {
  let dx = x - px;
  let dy = y - py;
  let dz = z - pz;
  const ci = Math.cos(inward);
  const si = Math.sin(inward);
  [dy, dz] = [dy * ci - dz * si, dy * si + dz * ci];
  const cb = Math.cos(back);
  const sb = Math.sin(back);
  [dx, dy] = [dx * cb - dy * sb, dx * sb + dy * cb];
  return [dx + px, dy + py, dz + pz];
}

/** Undoes turnAbout (back first, then inward). */
export function turnBack([x, y, z], [px, py, pz], back, inward) {
  let dx = x - px;
  let dy = y - py;
  let dz = z - pz;
  const cb = Math.cos(-back);
  const sb = Math.sin(-back);
  [dx, dy] = [dx * cb - dy * sb, dx * sb + dy * cb];
  const ci = Math.cos(-inward);
  const si = Math.sin(-inward);
  [dy, dz] = [dy * ci - dz * si, dy * si + dz * ci];
  return [dx + px, dy + py, dz + pz];
}

/**
 * Bends what rises above the elbow `at` back and in, rigidly (a pipe stays
 * round), easing in over `blend` metres so the elbow stays smooth. Above the
 * riser's `top` the bend is undone again about that point's new place, so a ram
 * head keeps facing forward. Works on the part's baked vertices and normals.
 */
function bendUpper(mesh, { at, top, blend, back, inward, headBlend }) {
  const headPivot = turnAbout(top, at, back, inward);
  const ORIGIN = [0, 0, 0];
  const done = new Set();
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const nor = prim.getAttribute('NORMAL');
    if (done.has(pos)) continue;
    done.add(pos);
    const v = [0, 0, 0];
    const n = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i += 1) {
      pos.getElement(i, v);
      const t = smoothstep(at[1], at[1] + blend, v[1]);
      const h = smoothstep(top[1], top[1] + headBlend, v[1]);
      let p = turnAbout(v, at, back * t, inward * t);
      if (h > 0) p = turnBack(p, headPivot, back * h, inward * h);
      pos.setElement(i, p);
      if (nor) {
        nor.getElement(i, n);
        let q = turnAbout(n, ORIGIN, back * t, inward * t);
        if (h > 0) q = turnBack(q, ORIGIN, back * h, inward * h);
        nor.setElement(i, q);
      }
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: { car: { type: 'string' }, parts: { type: 'string' }, out: { type: 'string', default: join(root, 'assets/models/toyota-hilux.glb') } },
  });
  if (!values.car || !values.parts) throw new Error('usage: --car <car.glb> --parts <folder> [--out <file>]');
  if (!process.env.GLTF_TOOLS) throw new Error('set GLTF_TOOLS to a node_modules folder holding @gltf-transform/* and meshoptimizer (see the top of this file)');
  const need = createRequire(join(resolve(process.env.GLTF_TOOLS), 'noop.js'));
  const { NodeIO, getBounds } = need('@gltf-transform/core');
  const { ALL_EXTENSIONS, EXTMeshoptCompression } = need('@gltf-transform/extensions');
  const { mergeDocuments, prune, dedup, weld, simplify, quantize, textureCompress, transformMesh, unpartition } = need('@gltf-transform/functions');
  const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = need('meshoptimizer');
  const sharp = need('sharp');
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

  const car = await io.read(values.car);
  // Rebuilding over an earlier output: drop its parts first.
  for (const scene of car.getRoot().listScenes()) {
    if (scene.getName() !== PARTS_SCENE) continue;
    scene.traverse((n) => n.dispose());
    scene.dispose();
  }
  await car.transform(prune());

  const sceneNodes = [];
  for (const part of PARTS) {
    const file = join(values.parts, part.file);
    if (!existsSync(file)) throw new Error(`missing ${file}`);
    const doc = await io.read(file);
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];

    // Source turn → showroom axes.
    let turn = part.mirrorZ ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1] : IDENTITY;
    for (const [axis, a] of part.turn ?? []) turn = multiply(rotation(axis, a), turn);

    // Bake each kept mesh's world placement + the turn into its vertices.
    const kept = [];
    scene.traverse((node) => {
      if (!node.getMesh()) return;
      if (part.keep && !part.keep.test(node.getName())) return;
      kept.push({ node, world: node.getWorldMatrix() });
    });
    if (!kept.length) throw new Error(`${part.key}: no meshes matched in ${part.file}`);
    const holder = doc.createNode(`part_${part.key}`);
    const fresh = doc.createScene(PARTS_SCENE).addChild(holder);
    kept.forEach(({ node, world }, i) => {
      const mesh = node.getMesh().clone();
      transformMesh(mesh, multiply(turn, world));
      mesh.setName(`part_${part.key}_${i}`);
      holder.addChild(doc.createNode(`part_${part.key}_${i}`).setMesh(mesh));
    });
    if (part.bend) holder.listChildren().forEach((n) => bendUpper(n.getMesh(), part.bend));
    for (const s of doc.getRoot().listScenes()) if (s !== fresh) s.dispose();
    doc.getRoot().setDefaultScene(fresh);
    await doc.transform(prune());

    // Footprint centred on x = z = 0, bottom on y = 0.
    const b = getBounds(fresh);
    const shift = translation([-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2]);
    holder.listChildren().forEach((n) => transformMesh(n.getMesh(), shift));

    for (const m of doc.getRoot().listMaterials()) m.setName(`part_${part.key}_${m.getName() || 'material'}`);
    for (const t of doc.getRoot().listTextures()) t.setName(`part_${part.key}_${t.getName() || 'texture'}`);

    await doc.transform(
      dedup(),
      weld(),
      ...(part.simplify ? [simplify({ simplifier: MeshoptSimplifier, ratio: part.simplify, error: 0.001 })] : []),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512] }),
      prune(),
      quantize(),
    );
    const size = getBounds(fresh);
    console.log(`${part.key}: ${size.max.map((v, i) => (v - size.min[i]).toFixed(2)).join(' × ')} m`);

    const before = new Set(car.getRoot().listScenes());
    mergeDocuments(car, doc);
    const added = car.getRoot().listScenes().find((s) => !before.has(s));
    added.listChildren().forEach((n) => sceneNodes.push(n));
    added.dispose();
  }

  // All parts under one scene; the car stays the default scene the loader shows.
  const partsScene = car.createScene(PARTS_SCENE);
  sceneNodes.forEach((n) => partsScene.addChild(n));

  // mergeDocuments leaves one buffer per source file; a .glb holds exactly one.
  await car.transform(unpartition(), prune());
  car.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(values.out, car);
  console.log(`wrote ${values.out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
