/**
 * The 3D garage scene — runs INSIDE the WebView, not in React Native.
 *
 * This file is bundled together with three.js by `npm run build:showroom` into
 * `sceneBundle.generated.ts` (one self-contained script string). Edit here, then
 * re-run the build; a test fails if the bundle is stale.
 *
 * The car is a real 3D model (.glb) when the app has one for it (MODELS below):
 * the page asks for it with {type:'want-model'} and the app sends the file in
 * (base64 chunks on a phone, an ArrayBuffer on web). Until it arrives the stage
 * stays behind the app's loading cover; if it never arrives or cannot be read,
 * the code-drawn sample car is shown instead, so the garage always opens.
 * The garage and every part are drawn in code. Each part is a named group on the
 * car, so swapping a sample part for a real model later only changes how that
 * one group is built.
 *
 * Page API (called from the app with injectJavaScript):
 *   window.showroom.setParts(['bumper', 'snorkel'])   – what is fitted
 *   window.showroom.setPaint('#a3151c')               – body colour
 *   window.showroom.setInsets(0.1, 0.4)               – share of the screen the
 *                                                       app covers, top / bottom
 *   window.showroom.focus('bumper')                   – glide the camera to a part
 *   window.showroom.setView({ night, stock })         – night mode (lamps on) and
 *                                                       the before/after stock view
 *   window.showroom.tour(['bumper', 'snorkel'])       – camera visits each part
 *   window.showroom.modelChunk(i, n, 'base64…')       – piece i of n of the .glb
 *   window.showroom.modelFailed()                     – the app could not read it
 * The page posts {type:'ready'} once the first frame is drawn,
 * {type:'error', message} if WebGL is unavailable, {type:'pick', key} when a
 * fitted part is tapped on the car, and {type:'tour-end'} when a tour stops.
 *
 * Units are metres. +X is the front of the car, +Y is up.
 */
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BackSide,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Fog,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  RingGeometry,
  Scene,
  Shape,
  Spherical,
  SpotLight,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const cfg = window.__SHOWROOM__ || {};
const ACCENT = cfg.accent || '#0a5c33';

function post(msg) {
  const text = JSON.stringify(msg);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(text);
  else if (window.parent && window.parent !== window) window.parent.postMessage(text, '*');
}

// ── materials ───────────────────────────────────────────────────────────────

// Car paint: a lacquered metallic, so the garage lights glint off a clear coat.
const paint = new MeshPhysicalMaterial({ color: cfg.paint || '#a3151c', metalness: 0.5, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.06 });
const glass = new MeshStandardMaterial({ color: '#0d1413', metalness: 0.85, roughness: 0.08 });
const trim = new MeshStandardMaterial({ color: '#151717', metalness: 0.25, roughness: 0.7 });
const gloss = new MeshStandardMaterial({ color: '#0c0d0d', metalness: 0.7, roughness: 0.22 });
const steel = new MeshStandardMaterial({ color: '#111313', metalness: 0.6, roughness: 0.45 });
const chrome = new MeshStandardMaterial({ color: '#c9cdcc', metalness: 0.9, roughness: 0.22 });
const rubber = new MeshStandardMaterial({ color: '#101010', metalness: 0, roughness: 0.92 });
const lamp = new MeshStandardMaterial({ color: '#ffffff', emissive: '#f4f8ff', emissiveIntensity: 1.6, roughness: 0.3 });
const tail = new MeshStandardMaterial({ color: '#c4122c', emissive: '#a00c20', emissiveIntensity: 1.1, roughness: 0.4 });
const bedLiner = new MeshStandardMaterial({ color: '#1c1e1e', metalness: 0.1, roughness: 0.9 });

// ── small builders ──────────────────────────────────────────────────────────

function box(w, h, d, mat, x, y, z) {
  const m = new Mesh(new BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

/** A round bar between two points — roll bars, racks, bull-bar hoops. */
function tube(from, to, r, mat) {
  const a = new Vector3(...from);
  const b = new Vector3(...to);
  const len = a.distanceTo(b);
  const m = new Mesh(new CylinderGeometry(r, r, len, 14), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = true;
  return m;
}

function group(...children) {
  const g = new Group();
  children.forEach((c) => g.add(c));
  return g;
}

/** A flat outline pushed out sideways, centred on the car's middle. */
function slab(points, width, mat, bevel) {
  const s = new Shape();
  points.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  const b = bevel || 0;
  const geo = new ExtrudeGeometry(s, {
    depth: width - b * 2,
    bevelEnabled: b > 0,
    bevelSize: b,
    bevelOffset: -b,
    bevelThickness: b,
    bevelSegments: 3,
  });
  geo.translate(0, 0, -(width / 2 - b));
  const m = new Mesh(geo, mat);
  m.castShadow = true;
  return m;
}

/** A pane lying on a sloped face that runs from `low` up to `high` (side-view points). */
function pane(low, high, width, mat, lift) {
  const dx = high[0] - low[0];
  const dy = high[1] - low[1];
  const len = Math.hypot(dx, dy);
  const facingFront = dx < 0;
  const m = new Mesh(new PlaneGeometry(width, len * 0.9), mat);
  m.rotation.y = facingFront ? Math.PI / 2 : -Math.PI / 2;
  const g = group(m);
  const tilt = Math.atan2(-dx, dy);
  g.rotation.z = tilt;
  const nx = (facingFront ? 1 : -1) * Math.cos(tilt);
  const ny = (facingFront ? 1 : -1) * Math.sin(tilt);
  g.position.set((low[0] + high[0]) / 2 + nx * lift, (low[1] + high[1]) / 2 + ny * lift, 0);
  return g;
}

// ── the sample pickup ───────────────────────────────────────────────────────

const HALF_W = 0.91; // half the body width
const CAB_HALF_W = 0.8; // the cabin is narrower than the body below it
const AXLE_F = 1.62;
const AXLE_R = -1.5;
const WHEEL_R = 0.42;
const WHEEL_Z = 0.8;
const BELT = 1.22; // top of the doors / bed rail
const ROOF = 1.84;

function buildBody() {
  // Lower body: one side outline from tailgate to nose, with both wheel arches cut in.
  const s = new Shape();
  const ARCH_R = 0.53;
  const SILL = 0.52;
  const arch = (cx) => {
    const a = Math.asin((SILL - WHEEL_R) / ARCH_R);
    s.lineTo(cx - ARCH_R * Math.cos(a), SILL);
    s.absarc(cx, WHEEL_R, ARCH_R, Math.PI - a, a, true);
  };
  s.moveTo(-2.72, 0.68);
  s.lineTo(-2.64, SILL);
  arch(AXLE_R);
  arch(AXLE_F);
  s.lineTo(2.5, SILL);
  s.lineTo(2.7, 0.64); // chin
  s.lineTo(2.73, 0.98); // nose
  s.lineTo(2.66, 1.09);
  s.lineTo(2.34, 1.15); // front edge of the bonnet
  s.lineTo(1.3, BELT); // base of the windscreen
  s.lineTo(-2.72, BELT); // doors, then the bed rail
  s.closePath();
  const geo = new ExtrudeGeometry(s, { depth: HALF_W * 2 - 0.12, bevelEnabled: true, bevelSize: 0.06, bevelOffset: -0.06, bevelThickness: 0.06, bevelSegments: 4, curveSegments: 24 });
  geo.translate(0, 0, -(HALF_W - 0.06));
  const lower = new Mesh(geo, paint);
  lower.castShadow = true;

  // Cabin: narrower than the body, so the doors have a shoulder like a real truck.
  const A_LOW = [1.32, BELT - 0.02];
  const A_HIGH = [0.6, ROOF - 0.02];
  const C_HIGH = [-0.74, ROOF];
  const C_LOW = [-0.92, BELT - 0.02];
  const cabin = slab([A_LOW, A_HIGH, C_HIGH, C_LOW], CAB_HALF_W * 2, paint, 0.05);
  const sideGlass = slab([[1.1, BELT + 0.05], [0.58, ROOF - 0.1], [-0.68, ROOF - 0.08], [-0.82, BELT + 0.05]], CAB_HALF_W * 2 + 0.012, glass);
  const pillars = group(
    box(0.07, 0.6, CAB_HALF_W * 2 + 0.02, gloss, 0.16, 1.5, 0), // B pillar
    box(0.03, 0.035, CAB_HALF_W * 2 + 0.03, gloss, 0.22, BELT + 0.03, 0),
  );
  const screen = pane(A_LOW, A_HIGH, CAB_HALF_W * 2 - 0.16, glass, 0.008);
  const rear = pane(C_LOW, C_HIGH, CAB_HALF_W * 2 - 0.3, glass, 0.008);

  // Bed: a dark tub set into the top of the rear body.
  const bed = box(1.64, 0.02, HALF_W * 2 - 0.32, bedLiner, -1.8, BELT + 0.006, 0);

  // Panel gaps and cladding: thin dark lines are what make a slab read as doors.
  const seams = group();
  [1.14, 0.2, -0.78].forEach((x) => {
    seams.add(box(0.012, 0.6, 0.006, trim, x, 0.9, HALF_W + 0.001));
    seams.add(box(0.012, 0.6, 0.006, trim, x, 0.9, -(HALF_W + 0.001)));
  });
  const cladding = group(
    box(2.0, 0.09, 0.02, trim, 0.06, 0.57, HALF_W),
    box(2.0, 0.09, 0.02, trim, 0.06, 0.57, -HALF_W),
  );
  const archTrim = (x, sgn) => {
    const m = new Mesh(new TorusGeometry(0.545, 0.028, 8, 28, Math.PI), trim);
    m.position.set(x, WHEEL_R, sgn * (HALF_W - 0.005));
    return m;
  };

  const face = group(
    // Big dark grille with slats, slim lamps either side, black lower bumper.
    box(0.05, 0.4, 1.16, gloss, 2.725, 0.86, 0),
    box(0.02, 0.03, 1.0, trim, 2.752, 0.95, 0),
    box(0.02, 0.03, 1.0, trim, 2.752, 0.86, 0),
    box(0.02, 0.03, 1.0, trim, 2.752, 0.77, 0),
    box(0.06, 0.1, 0.38, lamp, 2.7, 1.02, 0.7),
    box(0.06, 0.1, 0.38, lamp, 2.7, 1.02, -0.7),
    box(0.2, 0.2, HALF_W * 2 + 0.02, trim, 2.64, 0.6, 0),
    box(0.04, 0.14, 0.2, gloss, 2.735, 0.74, 0.74),
    box(0.04, 0.14, 0.2, gloss, 2.735, 0.74, -0.74),
    // Tall tail lamps, black handle, black step bumper.
    box(0.05, 0.42, 0.13, tail, -2.725, 0.98, HALF_W - 0.09),
    box(0.05, 0.42, 0.13, tail, -2.725, 0.98, -(HALF_W - 0.09)),
    box(0.02, 0.07, 0.36, gloss, -2.73, 1.02, 0),
    box(0.012, 0.012, HALF_W * 2 - 0.4, trim, -2.724, 0.8, 0),
    box(0.16, 0.16, HALF_W * 2 + 0.02, trim, -2.76, 0.6, 0),
  );
  const mirrors = group(
    box(0.12, 0.14, 0.22, gloss, 1.0, 1.34, CAB_HALF_W + 0.17),
    box(0.12, 0.14, 0.22, gloss, 1.0, 1.34, -(CAB_HALF_W + 0.17)),
    box(0.06, 0.04, 0.14, gloss, 1.02, 1.28, CAB_HALF_W + 0.05),
    box(0.06, 0.04, 0.14, gloss, 1.02, 1.28, -(CAB_HALF_W + 0.05)),
  );
  const handles = group();
  [0.36, -0.56].forEach((x) => {
    handles.add(box(0.16, 0.035, 0.03, gloss, x, 1.1, HALF_W + 0.005));
    handles.add(box(0.16, 0.035, 0.03, gloss, x, 1.1, -(HALF_W + 0.005)));
  });

  return group(
    lower, cabin, sideGlass, pillars, screen, rear, bed, seams, cladding, face, mirrors, handles,
    archTrim(AXLE_F, 1), archTrim(AXLE_F, -1), archTrim(AXLE_R, 1), archTrim(AXLE_R, -1),
  );
}

function buildWheel(x, z) {
  // A torus reads as a tyre (round shoulders); a plain cylinder reads as a drum.
  const tyre = new Mesh(new TorusGeometry(WHEEL_R - 0.13, 0.13, 14, 36), rubber);
  tyre.scale.z = 1.22;
  tyre.castShadow = true;
  const barrel = new Mesh(new CylinderGeometry(WHEEL_R - 0.14, WHEEL_R - 0.14, 0.24, 28), rubber);
  barrel.rotation.x = Math.PI / 2;
  const rim = new Mesh(new CylinderGeometry(WHEEL_R - 0.17, WHEEL_R - 0.17, 0.26, 28), gloss);
  rim.rotation.x = Math.PI / 2;
  const w = group(tyre, barrel, rim);
  const outer = Math.sign(z) * 0.135;
  for (let i = 0; i < 6; i += 1) {
    const spoke = box(0.42, 0.045, 0.02, steel, 0, 0, outer);
    spoke.rotation.z = (i * Math.PI) / 6;
    w.add(spoke);
  }
  const hub = new Mesh(new CylinderGeometry(0.055, 0.055, 0.3, 12), chrome);
  hub.rotation.x = Math.PI / 2;
  w.add(hub);
  w.position.set(x, WHEEL_R, z);
  return w;
}

// ── where parts sit on each car ─────────────────────────────────────────────
// Measured points of the car body (metres, body space: +X front, +Y up, +Z the
// car's right). Parts are built from these, so the same part fits whichever car
// is on stage. HILUX_FIT was measured off the real model by ray-casting.

const HILUX_FIT = {
  front: 2.59, // nose of the front bumper
  bumperY: 0.62, // middle of the front bumper
  bumperLow: 0.45, // its underside
  rear: -2.72, // back of the rear step bumper
  rearBumperY: 0.58,
  halfW: 0.9, // body side
  axleF: 1.602,
  axleR: -1.482,
  wheelR: 0.382,
  archTop: 0.97, // top of the front wheel arch
  archTopR: 0.875, // top of the rear one
  sillY: 0.5, // underside of the doors
  sillZ: 0.88,
  stepY: 0.37, // top of the side step (where the stock chrome step is)
  stepZ: 0.86,
  stepFront: 1.05,
  stepBack: -0.95,
  bonnetX: 1.75,
  bonnetY: 1.268,
  bonnetSlope: -0.11, // height change per metre forward
  cowlX: 1.3, // bottom of the windscreen
  cowlY: 1.3,
  roof: 1.785,
  roofFront: 0.42,
  roofBack: -0.9,
  roofHalfW: 0.6,
  pillarZ: 0.74, // A-pillar side at mid height
  cabBack: -0.97,
  bedRail: 1.2,
  bedBack: -2.6,
  bedHalfW: 0.8,
  bedFloor: 0.8,
  // Middle of each headlight cluster (night mode's beams start here).
  headX: 2.33,
  headY: 1.02,
  headZ: 0.66,
};

/** The same points on the code-drawn fallback car. */
const DRAWN_FIT = {
  front: 2.74,
  bumperY: 0.72,
  bumperLow: 0.5,
  rear: -2.76,
  rearBumperY: 0.62,
  halfW: HALF_W,
  axleF: AXLE_F,
  axleR: AXLE_R,
  wheelR: WHEEL_R,
  archTop: 1.0,
  archTopR: 1.0,
  sillY: 0.47,
  sillZ: HALF_W,
  stepY: 0.42,
  stepZ: HALF_W + 0.06,
  stepFront: AXLE_F - (1.0 - WHEEL_R) - 0.06,
  stepBack: AXLE_R + (1.0 - WHEEL_R) + 0.06,
  bonnetX: 1.86,
  bonnetY: 1.2,
  bonnetSlope: -0.067,
  cowlX: 1.3,
  cowlY: 1.25,
  roof: ROOF,
  roofFront: 0.55,
  roofBack: -0.75,
  roofHalfW: CAB_HALF_W - 0.04,
  pillarZ: CAB_HALF_W,
  cabBack: -1.04,
  bedRail: BELT,
  bedBack: -2.66,
  bedHalfW: HALF_W - 0.08,
  bedFloor: 0.85,
  headX: 2.66,
  headY: BELT - 0.05,
  headZ: HALF_W - 0.22,
};

// ── real car models ─────────────────────────────────────────────────────────
// How to stand each car's .glb in the garage. Keys are car slugs (slots.ts).
//   paint  – material names that carry the body colour (recoloured by setPaint)
//   glass  – material names of the windows (tinted: the source files are clear)
//   wheels – matches the pieces of each wheel; group 1 names which wheel it
//            belongs to (four wheels; they grow with the lift kit)
//   yaw    – turn (radians) so the car's front faces +X like the drawn car
//   stock  – the car's own pieces a fitted part replaces, by slot (hidden while it is fitted)

const MODELS = {
  'toyota-hilux': {
    paint: ['primary', 'hilux_mb01.7'],
    glass: ['glass', 'glass.001'],
    // three.js strips the dots from node names (wheel_rf.001 → wheel_rf001); both spellings match.
    wheels: /^(wheel_rf(?:\.?\d{3})?)_wheel_rf\.?\d/,
    yaw: -Math.PI / 2,
    fit: HILUX_FIT,
    // The chrome side step; our side steps go in its place.
    stock: { 'side-step': /^hilux_mb02_wheel_rf0_0$/ },
  },
};

/** Waiting longer than this for the app to send the model shows the drawn car. */
const MODEL_WAIT_MS = 30000;

function base64Bytes(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Parse a .glb and stand it in the garage: front to +X, wheels on y = 0, axles centred like the drawn car. */
function placeModel(gltf, spec) {
  const root = gltf.scene;
  root.rotation.y = spec.yaw;
  const holder = new Group();
  holder.add(root);
  holder.updateMatrixWorld(true);

  // Wheel pieces, grouped per wheel (compressing a model flattens its node tree,
  // so the pieces are matched by name rather than by a parent "wheel" node).
  const wheelParts = new Map();
  const stock = {};
  root.traverse((o) => {
    Object.entries(spec.stock || {}).forEach(([slot, re]) => {
      if (o.isMesh && re.test(o.name || '')) (stock[slot] = stock[slot] || []).push(o);
    });
    const wheel = (o.name || '').match(spec.wheels);
    if (wheel) {
      const key = wheel[1].replace('.', '');
      if (!wheelParts.has(key)) wheelParts.set(key, []);
      wheelParts.get(key).push(o);
    }
    if (!o.isMesh) return;
    o.castShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m) return;
      if (spec.paint.includes(m.name)) {
        // The source paint is a flat-colour texture. Every body panel gets the one
        // shared lacquer instead, which setPaint recolours (canopy included).
        o.material = Array.isArray(o.material) ? o.material.map((x) => (x === m ? paint : x)) : paint;
      } else if (spec.glass.includes(m.name)) {
        m.color.set('#0b1112');
        m.opacity = 0.72;
        m.metalness = 0.6;
        m.roughness = 0.05;
        m.transparent = true;
      }
    });
  });

  const box = new Box3().setFromObject(holder);
  // Stand it on the floor and centre it across.
  root.position.y -= box.min.y;
  root.position.z -= (box.min.z + box.max.z) / 2;
  // Centre the wheelbase where the drawn car's is, so the sample parts land in the same places.
  holder.updateMatrixWorld(true);
  const boxOf = (meshes) => meshes.reduce((b, m) => b.expandByObject(m), new Box3());
  const wheelGroups = [...wheelParts.values()];
  const centres = wheelGroups.map((meshes) => boxOf(meshes).getCenter(new Vector3()));
  if (centres.length >= 2) {
    const xs = centres.map((c) => c.x);
    root.position.x += (AXLE_F + AXLE_R) / 2 - (Math.min(...xs) + Math.max(...xs)) / 2;
  } else {
    root.position.x -= (box.min.x + box.max.x) / 2;
  }
  holder.updateMatrixWorld(true);

  // Each wheel moves to a pivot at its own centre, so the lift kit can grow it in place.
  const wheels = wheelGroups.map((meshes) => {
    const c = boxOf(meshes).getCenter(new Vector3());
    const pivot = new Group();
    pivot.position.copy(c);
    pivot.userData.r = c.y;
    holder.add(pivot);
    pivot.updateMatrixWorld(true);
    meshes.forEach((m) => pivot.attach(m));
    return pivot;
  });
  // Wheels moved to their pivots above; stock pieces must stay hideable.
  const keepApart = new Set(Object.values(stock).flat());
  mergeByMaterial(holder, root, keepApart);
  return { body: holder, wheels, fit: spec.fit, models: partModels(gltf), stock };
}

/** A geometry's position / normal / uv as plain floats, indexed, in `matrix`'s space. */
function plainGeometry(geo, matrix, withUv) {
  const read = (a, size) => {
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i += 1) {
      // getX/Y/Z undo quantisation (normalised integers) and interleaving.
      out[i * size] = a.getX(i);
      out[i * size + 1] = a.getY(i);
      if (size === 3) out[i * size + 2] = a.getZ(i);
    }
    return new BufferAttribute(out, size);
  };
  const g = new BufferGeometry();
  g.setAttribute('position', read(geo.attributes.position, 3));
  if (geo.attributes.normal) g.setAttribute('normal', read(geo.attributes.normal, 3));
  if (withUv) g.setAttribute('uv', read(geo.attributes.uv, 2));
  const n = geo.attributes.position.count;
  const index = geo.index ? Array.from(geo.index.array) : Array.from({ length: n }, (_, i) => i);
  // A mirrored piece's triangles turn inside out once its mirror is baked in; turn them back.
  if (matrix.determinant() < 0) {
    for (let i = 0; i + 2 < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  }
  g.setIndex(index);
  g.applyMatrix4(matrix);
  return g;
}

/**
 * Joins the car's fixed pieces that share a material into one mesh each. The
 * file has ~300 pieces, and every one is a draw call (twice, with its shadow):
 * measured, that is most of what a phone spends turning the car. Pieces in
 * `keepApart` (and wheels, already moved off `root`) stay as they are.
 */
function mergeByMaterial(holder, root, keepApart) {
  holder.updateMatrixWorld(true);
  const toHolder = new Matrix4().copy(holder.matrixWorld).invert();
  const sets = new Map();
  root.traverse((o) => {
    if (!o.isMesh || keepApart.has(o) || Array.isArray(o.material) || o.isSkinnedMesh || o.morphTargetInfluences) return;
    const g = o.geometry;
    if (!g.attributes.position) return;
    const withUv = Boolean(g.attributes.uv && g.attributes.normal);
    const key = `${o.material.uuid}|${withUv}|${Boolean(g.attributes.normal)}`;
    if (!sets.has(key)) sets.set(key, { material: o.material, withUv, meshes: [] });
    sets.get(key).meshes.push(o);
  });
  sets.forEach(({ material, withUv, meshes }) => {
    if (meshes.length < 2) return;
    let merged = null;
    try {
      merged = mergeGeometries(meshes.map((m) => plainGeometry(m.geometry, toHolder.clone().multiply(m.matrixWorld), withUv)));
    } catch {
      merged = null;
    }
    // Could not join (an odd piece): leave these as they were.
    if (!merged) return;
    merged.computeBoundingSphere();
    const joined = new Mesh(merged, material);
    joined.castShadow = true;
    joined.receiveShadow = meshes.some((m) => m.receiveShadow);
    joined.name = `joined_${material.name || 'material'}`;
    holder.add(joined);
    meshes.forEach((m) => {
      m.removeFromParent();
      m.geometry.dispose();
    });
  });
}

/**
 * The real part models shipped in the car's file (its scene "parts"), by model
 * name. Made by scripts/build-showroom-model.mjs: front to +X, metres, middle of
 * the footprint at x = z = 0, bottom at y = 0.
 */
function partModels(gltf) {
  const out = {};
  const scene = (gltf.scenes || []).find((s) => s.name === 'parts');
  if (!scene) return out;
  [...scene.children].forEach((node) => {
    const name = /^part_([a-z-]+)$/.exec(node.name || '');
    if (!name) return;
    scene.remove(node);
    node.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    node.updateMatrixWorld(true);
    node.userData.size = new Box3().setFromObject(node).getSize(new Vector3());
    out[name[1]] = node;
  });
  return out;
}

// ── sample parts ────────────────────────────────────────────────────────────
// One builder per fit-on slot (keys match src/garage/slots.ts), each built from
// the car's FIT points. Everything is in the car body's own space, so a lift kit
// raises fitted parts with the body.

const powder = new MeshStandardMaterial({ color: '#141515', metalness: 0.55, roughness: 0.42 });
const ribbed = new MeshStandardMaterial({ color: '#2a2c2c', metalness: 0.7, roughness: 0.35 });
const led = new MeshStandardMaterial({ color: '#fff8e8', emissive: '#ffe9b8', emissiveIntensity: 2.2, roughness: 0.2 });

const side = (fn) => group(fn(1), fn(-1));

/** A smooth bent tube through the given points (snorkels, hoops). */
function bentTube(points, r, mat) {
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), false, 'catmullrom', 0.2);
  const m = new Mesh(new TubeGeometry(curve, 48, r, 12, false), mat);
  m.castShadow = true;
  return m;
}

/** A round lamp facing forward (+X). */
function roundLamp(x, y, z, r) {
  const can = new Mesh(new CylinderGeometry(r, r * 0.9, 0.08, 20), powder);
  can.rotation.z = Math.PI / 2;
  can.position.set(x, y, z);
  const lens = new Mesh(new CylinderGeometry(r * 0.82, r * 0.82, 0.01, 20), led);
  lens.rotation.z = Math.PI / 2;
  lens.position.set(x + 0.041, y, z);
  return group(can, lens);
}

/** A flat ring sector (wheel-arch flare) standing in the car's side plane. */
function arch(inner, outer, from, to, depth, mat) {
  const s = new Shape();
  s.absarc(0, 0, outer, from, to, false);
  s.absarc(0, 0, inner, to, from, true);
  s.closePath();
  const geo = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 24 });
  geo.translate(0, 0, -depth / 2);
  const m = new Mesh(geo, mat);
  m.castShadow = true;
  return m;
}

const PART_BUILDERS = {
  // Steel bull-bar bumper: a full-width beam over the stock bumper, a centre
  // hoop to the bonnet line, and two LED spot lamps. A matching rear step bumper.
  bumper: (f) => {
    const x = f.front + 0.05;
    const top = f.bonnetY - 0.06 + f.bonnetSlope * (f.front - f.bonnetX);
    const w = f.halfW + 0.03;
    const beam = slab([[0.14, 0.18], [0.1, -0.12], [-0.22, -0.2], [-0.26, 0.18]], w * 2, powder, 0.02);
    beam.position.set(x, f.bumperY, 0);
    const skid = box(0.36, 0.03, 0.9, ribbed, x - 0.12, f.bumperLow - 0.04, 0);
    skid.rotation.z = 0.25;
    return group(
      beam,
      skid,
      // centre hoop
      bentTube([[x - 0.02, f.bumperY + 0.16, 0.42], [x - 0.08, top, 0.38], [x - 0.08, top, -0.38], [x - 0.02, f.bumperY + 0.16, -0.42]], 0.032, powder),
      tube([x - 0.06, top - 0.16, 0.4], [x - 0.06, top - 0.16, -0.4], 0.022, powder),
      // wing tubes round the lamps
      side((s) => bentTube([[x - 0.04, f.bumperY + 0.16, s * 0.42], [x - 0.12, f.bumperY + 0.3, s * (w - 0.12)], [x - 0.3, f.bumperY + 0.16, s * w]], 0.026, powder)),
      roundLamp(x + 0.1, f.bumperY + 0.02, 0.62, 0.075),
      roundLamp(x + 0.1, f.bumperY + 0.02, -0.62, 0.075),
      // rear step bumper
      box(0.2, 0.2, w * 2, powder, f.rear - 0.08, f.rearBumperY - 0.08, 0),
      box(0.18, 0.025, 0.9, ribbed, f.rear - 0.12, f.rearBumperY + 0.03, 0),
    );
  },
  // Winch on a cradle under the grille (it sits inside the bull bar when both are fitted).
  winch: (f) => {
    const x = f.front + 0.16;
    const y = f.bumperY - 0.05;
    const drum = new Mesh(new CylinderGeometry(0.07, 0.07, 0.34, 20), ribbed);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(x, y, 0);
    drum.castShadow = true;
    const motor = new Mesh(new CylinderGeometry(0.075, 0.075, 0.16, 20), powder);
    motor.rotation.x = Math.PI / 2;
    motor.position.set(x, y, 0.25);
    const fairlead = box(0.03, 0.09, 0.26, steel, x + 0.1, y, 0);
    const hook = new Mesh(new TorusGeometry(0.035, 0.01, 8, 16, Math.PI * 1.5), chrome);
    hook.position.set(x + 0.14, y - 0.06, 0);
    return group(drum, motor, box(0.14, 0.15, 0.1, powder, x, y, -0.22), fairlead, hook, box(0.2, 0.03, 0.6, powder, x - 0.02, y - 0.1, 0));
  },
  // Raised air intake: into the left fender ahead of the windscreen, up the A-pillar, ram head at roof height.
  snorkel: (f) => {
    const z = -(f.halfW + 0.035);
    const zp = -(f.pillarZ + 0.11);
    const xTop = f.roofFront + 0.12;
    const yTop = f.roof + 0.08;
    const pipe = bentTube(
      [
        [f.cowlX + 0.42, f.archTop + 0.14, z],
        [f.cowlX + 0.1, f.archTop + 0.2, z],
        [f.cowlX - 0.06, f.cowlY + 0.05, (z + zp) / 2],
        [(f.cowlX + xTop) / 2 - 0.05, (f.cowlY + yTop) / 2 + 0.02, zp],
        [xTop, yTop, zp],
      ],
      0.05,
      powder,
    );
    const head = slab([[0.16, 0.08], [0.18, -0.06], [-0.08, -0.08], [-0.1, 0.06]], 0.17, powder, 0.03);
    head.position.set(xTop + 0.04, yTop + 0.06, zp);
    return group(pipe, head, box(0.18, 0.12, 0.012, powder, f.cowlX + 0.42, f.archTop + 0.12, z - 0.02));
  },
  // Bolt-on flares round all four arches.
  'fender-flare': (f) => {
    const one = (x, s) => {
      const r = (x > 0 ? f.archTop : f.archTopR) - f.wheelR;
      // A slim band hugging the arch's lip: 7 cm proud of it, standing 5 cm off the body.
      const m = arch(r - 0.01, r + 0.06, 0.07, Math.PI - 0.1, 0.1, powder);
      m.position.set(x, f.wheelR, s * (f.sillZ + 0.015));
      return m;
    };
    return group(one(f.axleF, 1), one(f.axleF, -1), one(f.axleR, 1), one(f.axleR, -1));
  },
  // Steel side steps between the arches, with a ribbed tread.
  'side-step': (f) => {
    // Takes the place of the car's own step (hidden while this one is fitted).
    const len = f.stepFront - f.stepBack;
    const mid = (f.stepFront + f.stepBack) / 2;
    const y = f.stepY - 0.03;
    return side((s) => {
      const z = s * f.stepZ;
      const g = group(box(len, 0.06, 0.2, powder, mid, y, z));
      // Rubber tread strips and end caps.
      for (let i = -1; i <= 1; i += 1) g.add(box(len - 0.1, 0.008, 0.035, rubber, mid, y + 0.034, z + i * 0.06));
      g.add(box(0.04, 0.07, 0.2, ribbed, f.stepFront - 0.02, y, z), box(0.04, 0.07, 0.2, ribbed, f.stepBack + 0.02, y, z));
      // Brackets back to the body.
      [f.stepFront - 0.3, mid, f.stepBack + 0.3].forEach((bx) => g.add(box(0.05, 0.05, 0.14, powder, bx, y + 0.02, s * (f.stepZ - 0.14))));
      return g;
    });
  },
  // Bonnet scoop lying on the bonnet's slope.
  'bonnet-hood': (f) => {
    const scoop = slab([[0.4, -0.02], [0.33, 0.11], [-0.34, 0.05], [-0.4, -0.02]], 0.7, gloss, 0.03);
    const mouth = box(0.02, 0.07, 0.56, rubber, 0.36, 0.05, 0);
    const g = group(scoop, mouth);
    g.position.set(f.bonnetX - 0.05, f.bonnetY + f.bonnetSlope * -0.05, 0);
    g.rotation.z = Math.atan(f.bonnetSlope);
    return g;
  },
  // Sports bar in the bed: hoop behind the cab, braces back to the rails, LED bar on top.
  'roll-bar': (f) => {
    const x = f.cabBack - 0.22;
    const z = f.bedHalfW - 0.03;
    const h = Math.min(f.roof - 0.04, f.bedRail + 0.48);
    const g = group(
      bentTube([[x, f.bedRail, z], [x, h - 0.08, z - 0.04], [x, h, z - 0.16], [x, h, -(z - 0.16)], [x, h - 0.08, -(z - 0.04)], [x, f.bedRail, -z]], 0.04, powder),
      side((s) => tube([x - 0.02, h - 0.12, s * (z - 0.05)], [x - 0.85, f.bedRail + 0.02, s * z], 0.032, powder)),
      side((s) => box(0.14, 0.02, 0.12, powder, x, f.bedRail + 0.01, s * z)),
    );
    const bar = box(0.07, 0.07, 0.9, powder, x + 0.02, h + 0.06, 0);
    const glow = box(0.01, 0.04, 0.86, led, x + 0.06, h + 0.06, 0);
    g.add(bar, glow);
    return g;
  },
  // Roller shutter over the bed: canister at the front, slatted cover to the tailgate.
  'roller-shutter': (f) => {
    const x0 = f.cabBack - 0.05;
    const len = x0 - (f.bedBack + 0.02);
    const w = (f.bedHalfW + 0.04) * 2;
    const lid = group(
      box(len, 0.03, w, ribbed, x0 - len / 2, f.bedRail + 0.02, 0),
      box(0.22, 0.12, w, powder, x0 - 0.11, f.bedRail + 0.06, 0),
      side((s) => box(len, 0.04, 0.03, powder, x0 - len / 2, f.bedRail + 0.03, s * (w / 2))),
    );
    for (let i = 0; i < Math.floor((len - 0.3) / 0.09); i += 1) lid.add(box(0.012, 0.006, w - 0.04, steel, x0 - 0.3 - i * 0.09, f.bedRail + 0.038, 0));
    return lid;
  },
  // Body-colour canopy over the bed, with tinted side and rear windows.
  canopy: (f) => {
    const x0 = f.cabBack - 0.04;
    const x1 = f.bedBack + 0.02;
    const len = x0 - x1;
    const top = f.roof - 0.02;
    const shell = slab([[0, 0], [0, top - f.bedRail], [-len + 0.12, top - f.bedRail - 0.02], [-len, top - f.bedRail - 0.12], [-len, 0]], (f.bedHalfW + 0.06) * 2, paint, 0.04);
    shell.position.set(x0, f.bedRail, 0);
    const winY = f.bedRail + (top - f.bedRail) * 0.58;
    const winH = (top - f.bedRail) * 0.42;
    return group(
      shell,
      side((s) => box(len - 0.4, winH, 0.01, glass, (x0 + x1) / 2 + 0.05, winY, s * (f.bedHalfW + 0.065))),
      box(0.01, winH, (f.bedHalfW - 0.1) * 2, glass, x1 - 0.005, winY - 0.03, 0),
      box(len, 0.03, (f.bedHalfW + 0.06) * 2, trim, (x0 + x1) / 2, f.bedRail + 0.01, 0),
    );
  },
  // Flat platform rack on the roof with a wind deflector at the front.
  'roof-rack': (f) => {
    const y = f.roof + 0.09;
    const z = f.roofHalfW - 0.02;
    const xf = f.roofFront - 0.02;
    const xb = f.roofBack + 0.04;
    const rack = group(
      box(xf - xb, 0.04, 0.05, powder, (xf + xb) / 2, y, z),
      box(xf - xb, 0.04, 0.05, powder, (xf + xb) / 2, y, -z),
      box(0.05, 0.04, z * 2, powder, xf, y, 0),
      box(0.05, 0.04, z * 2, powder, xb, y, 0),
    );
    for (let x = xf - 0.15; x > xb + 0.05; x -= 0.16) rack.add(box(0.06, 0.02, z * 2 - 0.04, ribbed, x, y + 0.005, 0));
    const deflector = box(0.02, 0.09, z * 2, powder, xf + 0.03, y + 0.02, 0);
    deflector.rotation.z = -0.5;
    rack.add(deflector);
    [xf - 0.12, (xf + xb) / 2, xb + 0.12].forEach((x) => {
      rack.add(box(0.05, y - f.roof + 0.04, 0.05, powder, x, f.roof - 0.02 + (y - f.roof) / 2, z));
      rack.add(box(0.05, y - f.roof + 0.04, 0.05, powder, x, f.roof - 0.02 + (y - f.roof) / 2, -z));
    });
    return rack;
  },
};

// ── real part models ────────────────────────────────────────────────────────
// Slots that have a real 3D model (see partModels). Each piece names its model and
// where it goes, from the car's fit points `f` and the model's own size `s`:
//   at    – where the middle of the model's footprint goes (its bottom is y = 0)
//   scale – one number, or [x, y, z]
//   tilt  – nose up/down (radians about Z); roll – lean sideways (about X)
//   material – replaces the model's own (body colour, powder coat)
// Slots not listed here, and the drawn fallback car, use PART_BUILDERS.

const PART_MODELS = {
  bumper: [
    {
      model: 'bumper',
      place: (f, s) => {
        const k = ((f.halfW + 0.04) * 2) / s.z;
        return { scale: k, at: [f.front + 0.12 - (s.x * k) / 2, f.bumperLow - 0.1, 0] };
      },
    },
  ],
  // Its run sits on the fender's side under the shoulder line; the riser (bent to
  // the pillar's rake when the file was built) then lies along the A-pillar.
  snorkel: [{ model: 'snorkel', place: (f, s) => ({ at: [f.cowlX + 0.07, f.archTop + 0.14, -(f.halfW + 0.08 - s.z / 2)] }) }],
  'roll-bar': [
    {
      model: 'roll-bar',
      material: powder,
      place: (f, s) => {
        const k = (f.bedHalfW * 2 + 0.04) / s.z;
        const h = (f.roof - 0.02 - f.bedRail) / s.y;
        return { scale: [k, h, k], at: [f.cabBack - 0.1 - (s.x * k) / 2, f.bedRail - 0.02, 0] };
      },
    },
    { model: 'led-bar', place: (f, s) => ({ at: [f.cabBack - 0.1 - s.x / 2, f.roof - 0.02, 0] }) },
  ],
  'bonnet-hood': [
    {
      model: 'bonnet-scoop',
      material: paint,
      place: (f, s) => {
        const k = 0.56 / s.z;
        return { scale: [k, k * 0.8, k], tilt: Math.atan(f.bonnetSlope), at: [f.bonnetX - 0.02, f.bonnetY - 0.01 - f.bonnetSlope * 0.02, 0] };
      },
    },
  ],
};

/** A copy of a part model, placed on the car. */
function fitModel(template, piece, f) {
  const { at, scale = 1, tilt = 0, roll = 0 } = piece.place(f, template.userData.size);
  const m = template.clone();
  if (piece.material) {
    m.traverse((o) => {
      if (o.isMesh) o.material = piece.material;
    });
  }
  const g = new Group();
  g.add(m);
  if (Array.isArray(scale)) g.scale.set(...scale);
  else g.scale.setScalar(scale);
  g.rotation.set(roll, 0, tilt);
  g.position.set(...at);
  return g;
}

/** How slot `key` is built on the car on stage: its real model when the car's file has it, else drawn. */
function partBuilder(key, models) {
  const pieces = PART_MODELS[key];
  if (pieces && pieces.every((p) => models[p.model])) return (f) => group(...pieces.map((p) => fitModel(models[p.model], p, f)));
  return PART_BUILDERS[key];
}

/** Not a bolt-on: a lift kit raises the body and fits taller tyres. */
const LIFT_KEY = 'lift-kit';
const LIFT_BODY = 0.13;
const LIFT_WHEEL = 1.1;
/** How far above its place a newly fitted part starts. */
const PART_DROP = 0.35;

/**
 * Where the camera goes when a slot is chosen, so the part is in view (as in
 * motorbike configurators). [turn around the car (0 = straight at the front,
 * + towards its right side), height angle from straight down, distance].
 */
const FOCUS = {
  paint: [0.78, 1.3, 1],
  bumper: [0.35, 1.38, 0.78],
  winch: [0.2, 1.4, 0.72],
  'bonnet-hood': [0.45, 1.02, 0.82],
  snorkel: [-0.75, 1.3, 0.85],
  'fender-flare': [1.25, 1.42, 0.98],
  'side-step': [1.45, 1.42, 1],
  'lift-kit': [1.35, 1.45, 1],
  'roll-bar': [2.35, 1.12, 0.9],
  'roller-shutter': [2.5, 0.95, 0.9],
  canopy: [2.3, 1.2, 0.95],
  'roof-rack': [0.95, 0.85, 0.95],
};

// ── the garage ──────────────────────────────────────────────────────────────
// An underground workshop: raw concrete with tags on it, neon on the walls,
// strip lights and ducts overhead, a wet floor, tyres and tools lying about.

const ROOM_X = 8.5; // half the room's width (along the car)
const ROOM_Z = 8.5; // half its depth
const ROOM_H = 5.0;
const PLINTH_H = 0; // the car stands on the floor, like in a real workshop

/** A picture drawn in code, so the garage needs no image files. */
function canvasTexture(w, h, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Deterministic noise, so the garage looks the same every time it opens. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Edges of a hexagon grid (cells of side `a`) clipped to a w × d rectangle round the origin, as [x1, z1, x2, z2]. */
function hexEdges(w, d, a) {
  const hw = w / 2;
  const hd = d / 2;
  const dx = a * 1.5;
  const dz = a * Math.sqrt(3);
  const out = new Map();
  // Clip p→q to the rectangle (Liang–Barsky); null when it misses.
  const clip = (x1, z1, x2, z2) => {
    let t0 = 0;
    let t1 = 1;
    const ex = x2 - x1;
    const ez = z2 - z1;
    for (const [p, q] of [[-ex, x1 + hw], [ex, hw - x1], [-ez, z1 + hd], [ez, hd - z1]]) {
      if (p === 0) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    return t0 < t1 - 1e-6 ? [x1 + ex * t0, z1 + ez * t0, x1 + ex * t1, z1 + ez * t1] : null;
  };
  const ni = Math.ceil(hw / dx) + 1;
  const nj = Math.ceil(hd / dz) + 1;
  for (let i = -ni; i <= ni; i += 1) {
    for (let j = -nj; j <= nj; j += 1) {
      const cx = i * dx;
      const cz = j * dz + (Math.abs(i) % 2 ? dz / 2 : 0);
      for (let k = 0; k < 6; k += 1) {
        const a0 = (k * Math.PI) / 3;
        const a1 = ((k + 1) * Math.PI) / 3;
        const seg = clip(cx + a * Math.cos(a0), cz + a * Math.sin(a0), cx + a * Math.cos(a1), cz + a * Math.sin(a1));
        if (!seg) continue;
        const key = `${((seg[0] + seg[2]) / 2).toFixed(3)},${((seg[1] + seg[3]) / 2).toFixed(3)}`;
        out.set(key, seg);
      }
    }
  }
  // The frame round the grid.
  out.set('f1', [-hw, -hd, hw, -hd]);
  out.set('f2', [-hw, hd, hw, hd]);
  out.set('f3', [-hw, -hd, -hw, hd]);
  out.set('f4', [hw, -hd, hw, hd]);
  return [...out.values()];
}

/** The hexagon LED ceiling light as ONE mesh (one draw call), lit side down, at height y. */
function hexLight(w, d, a, y, mat) {
  const parts = hexEdges(w, d, a).map(([x1, z1, x2, z2]) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const g = new BoxGeometry(len + 0.03, 0.03, 0.045);
    g.rotateY(-Math.atan2(z2 - z1, x2 - x1));
    g.translate((x1 + x2) / 2, y, (z1 + z2) / 2);
    return g;
  });
  const m = new Mesh(mergeGeometries(parts), mat);
  parts.forEach((g) => g.dispose());
  return m;
}

/** Charcoal acoustic slats, upright. */
function slatWall(g, w, h) {
  g.fillStyle = '#131417';
  g.fillRect(0, 0, w, h);
  const step = w / 32;
  for (let x = 0; x < w; x += step) {
    const grad = g.createLinearGradient(x, 0, x + step, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.05)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.015)');
    grad.addColorStop(0.86, 'rgba(0,0,0,0.25)');
    grad.addColorStop(1, 'rgba(0,0,0,0.7)');
    g.fillStyle = grad;
    g.fillRect(x, 0, step, h);
  }
}

/** Black epoxy with a fine metallic flake. */
function epoxyFloor(g, w, h) {
  const rand = rng(11);
  g.fillStyle = '#0d0e10';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 5000; i += 1) {
    const v = 40 + Math.floor(rand() * 90);
    g.fillStyle = `rgba(${v},${v},${v + 8},${0.18 + rand() * 0.25})`;
    g.fillRect(rand() * w, rand() * h, 1 + rand() * 1.5, 1 + rand() * 1.5);
  }
}

/** Fine concentric lines: a turned-aluminium turntable top. */
function turnedMetal(g, w, h) {
  g.fillStyle = '#17181a';
  g.fillRect(0, 0, w, h);
  const rand = rng(23);
  for (let r = 4; r < w / 2; r += 1.5) {
    const v = 22 + Math.floor(rand() * 18);
    g.strokeStyle = `rgba(${v},${v},${v + 3},0.9)`;
    g.lineWidth = 1;
    g.beginPath();
    g.arc(w / 2, h / 2, r, 0, Math.PI * 2);
    g.stroke();
  }
}

/**
 * Shade under the car, for the turntable (as its ambient-occlusion map): the car
 * hides the ceiling from the floor beneath it, which a reflection map alone
 * cannot know. `r` is the disc's radius; the car stands centred on its wheelbase.
 */
function underCar(r) {
  return (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    const cx = w / 2 + ((AXLE_F + AXLE_R) / 2 / r) * (w / 2);
    const sx = (2.9 / r) * (w / 2);
    const sz = (1.15 / r) * (h / 2);
    g.save();
    g.translate(cx, h / 2);
    g.scale(sx, sz);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1.35);
    grad.addColorStop(0, 'rgba(20,20,20,1)');
    grad.addColorStop(0.6, 'rgba(45,45,45,1)');
    grad.addColorStop(0.78, 'rgba(120,120,120,1)');
    grad.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 1.35, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
}

/** A soft ring of light, brightest at `peak` (0–1 of the radius). */
function glowRing(peak) {
  return (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(Math.max(0, peak - 0.12), 'rgba(255,255,255,0)');
    grad.addColorStop(peak, 'rgba(255,255,255,0.85)');
    grad.addColorStop(Math.min(1, peak + 0.16), 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  };
}

/** The backlit brand wall: letter-spaced wordmark with a halo. */
function wordmark(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${Math.round(h * 0.42)}px 'Helvetica Neue', Arial, sans-serif`;
  if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.08)}px`;
  for (const [blur, alpha] of [[60, 0.55], [24, 0.7], [0, 1]]) {
    g.shadowColor = 'rgba(220,235,255,1)';
    g.shadowBlur = blur;
    g.globalAlpha = alpha;
    g.fillStyle = '#f4f8ff';
    g.fillText('AUTOBACS', w / 2, h * 0.42);
  }
  g.shadowBlur = 0;
  g.globalAlpha = 0.75;
  g.font = `600 ${Math.round(h * 0.11)}px 'Helvetica Neue', Arial, sans-serif`;
  if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.06)}px`;
  g.fillText('PERFORMANCE  GARAGE', w / 2, h * 0.84);
}

function tyre(r, wdt) {
  const t = new Mesh(new TorusGeometry(r - wdt * 0.45, wdt * 0.5, 10, 28), rubber);
  t.scale.z = 1.4;
  t.castShadow = true;
  t.receiveShadow = true;
  const rim = new Mesh(new CylinderGeometry(r * 0.55, r * 0.55, wdt * 0.8, 20), chrome);
  rim.rotation.x = Math.PI / 2;
  return group(t, rim);
}

/** The ceiling light grid's size and cell. */
const HEX_W = 7.6;
const HEX_D = 4.6;
const HEX_A = 0.42;

/**
 * The studio's reflection map: what the paint, glass, chrome and floor mirror.
 * The same hexagon grid and wall strips as the room, brighter than white so the
 * clear coat throws them back. Rendered once into a blurred map: free per frame.
 */
function studioEnvironment(renderer) {
  const env = new Scene();
  const dark = new MeshBasicMaterial({ color: '#060607', side: BackSide });
  // Centred on the car's middle, not the floor.
  const y0 = -TARGET_Y;
  env.add(box(ROOM_X * 2, ROOM_H, ROOM_Z * 2, dark, 0, y0 + ROOM_H / 2, 0));
  const hot = new MeshBasicMaterial({ color: new Color(1, 1, 1).multiplyScalar(9) });
  env.add(hexLight(HEX_W, HEX_D, HEX_A, y0 + ROOM_H - 0.06, hot));
  const strip = new MeshBasicMaterial({ color: new Color('#dfe8ff').multiplyScalar(6) });
  for (let z = -ROOM_Z + 1.2; z < ROOM_Z; z += 2.4) {
    env.add(box(0.05, ROOM_H - 1, 0.05, strip, -ROOM_X + 0.05, y0 + ROOM_H / 2, z));
    env.add(box(0.05, ROOM_H - 1, 0.05, strip, ROOM_X - 0.05, y0 + ROOM_H / 2, z));
  }
  // Two tall softboxes either side: long, soft highlights down the body sides.
  const soft = new MeshBasicMaterial({ color: new Color(1, 1, 1).multiplyScalar(2.6) });
  [-1, 1].forEach((side) => {
    env.add(box(9, 0.5, 0.05, soft, 0, y0 + 1.6, side * (ROOM_Z - 0.4)));
    env.add(box(0.05, 0.5, 9, soft, side * (ROOM_X - 0.4), y0 + 1.6, 0));
  });
  const pmrem = new PMREMGenerator(renderer);
  const map = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  env.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
  return map;
}

/**
 * A private detailing studio: glossy black epoxy floor, a hexagon LED ceiling
 * (its reflection runs over the paint, as in the real thing), charcoal slat
 * walls with upright light strips, a lit turntable under the car, a backlit
 * brand wall, a tool wall and a tyre rack. No coloured point lights — the room
 * lights the car through its reflection map (studioEnvironment): the old neon
 * point lights measured at ~38% of a frame. Returns the pieces the opening
 * light-up sequence animates.
 */
function buildGarage(scene) {
  const room = new Group();
  scene.add(room);

  const slats = new MeshStandardMaterial({ map: canvasTexture(1024, 64, slatWall, 6, 1), roughness: 0.75, metalness: 0.1, envMapIntensity: 0.4 });
  [
    [ROOM_X * 2, [0, ROOM_H / 2, -ROOM_Z], 0],
    [ROOM_X * 2, [0, ROOM_H / 2, ROOM_Z], Math.PI],
    [ROOM_Z * 2, [-ROOM_X, ROOM_H / 2, 0], Math.PI / 2],
    [ROOM_Z * 2, [ROOM_X, ROOM_H / 2, 0], -Math.PI / 2],
  ].forEach(([len, pos, ry]) => {
    const m = new Mesh(new PlaneGeometry(len, ROOM_H), slats);
    m.position.set(...pos);
    m.rotation.y = ry;
    m.receiveShadow = true;
    room.add(m);
  });

  // Epoxy floor: glossy enough to carry the ceiling's reflection.
  const floorMat = new MeshStandardMaterial({ map: canvasTexture(512, 512, epoxyFloor, ROOM_X / 1.5, ROOM_Z / 1.5), roughness: 0.2, metalness: 0.2, envMapIntensity: 0.9 });
  const floor = new Mesh(new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);

  const ceiling = new Mesh(new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), new MeshStandardMaterial({ color: '#0b0b0c', roughness: 1 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ROOM_H;
  room.add(ceiling);

  // Hexagon LED ceiling over the car, and its shallow black housing.
  const hexMat = new MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  room.add(hexLight(HEX_W, HEX_D, HEX_A, ROOM_H - 0.06, hexMat));
  room.add(box(HEX_W + 0.3, 0.04, HEX_D + 0.3, gloss, 0, ROOM_H - 0.02, 0));

  // Upright light strips down the walls.
  const stripMat = new MeshBasicMaterial({ color: '#dfe8ff', toneMapped: false });
  for (let z = -ROOM_Z + 1.2; z < ROOM_Z; z += 2.4) {
    room.add(box(0.04, ROOM_H - 1, 0.04, stripMat, -ROOM_X + 0.03, ROOM_H / 2, z));
    room.add(box(0.04, ROOM_H - 1, 0.04, stripMat, ROOM_X - 0.03, ROOM_H / 2, z));
  }
  for (let x = -ROOM_X + 1.2; x < ROOM_X; x += 2.4) {
    if (Math.abs(x + 1.5) < 3) continue; // clear of the brand wall
    room.add(box(0.04, ROOM_H - 1, 0.04, stripMat, x, ROOM_H / 2, -ROOM_Z + 0.03));
    room.add(box(0.04, ROOM_H - 1, 0.04, stripMat, x, ROOM_H / 2, ROOM_Z - 0.03));
  }
  // A light line along the foot of every wall.
  room.add(box(ROOM_X * 2, 0.03, 0.03, stripMat, 0, 0.06, -ROOM_Z + 0.03));
  room.add(box(ROOM_X * 2, 0.03, 0.03, stripMat, 0, 0.06, ROOM_Z - 0.03));
  room.add(box(0.03, 0.03, ROOM_Z * 2, stripMat, -ROOM_X + 0.03, 0.06, 0));
  room.add(box(0.03, 0.03, ROOM_Z * 2, stripMat, ROOM_X - 0.03, 0.06, 0));

  // Brand wall: a black gloss panel with the backlit wordmark.
  room.add(box(6.2, 2.4, 0.06, gloss, -1.5, 2.9, -ROOM_Z + 0.04));
  const mark = new Mesh(
    new PlaneGeometry(5.4, 1.35),
    new MeshBasicMaterial({ map: canvasTexture(1024, 256, wordmark), transparent: true, depthWrite: false, toneMapped: false }),
  );
  mark.position.set(-1.5, 2.95, -ROOM_Z + 0.08);
  room.add(mark);

  // Turntable: turned-aluminium disc, a thin accent light round its edge, and the edge's glow on the floor.
  const ringColour = new Color(ACCENT).lerp(new Color('#ffffff'), 0.25);
  const disc = new Mesh(
    new CircleGeometry(3.3, 96),
    new MeshStandardMaterial({
      map: canvasTexture(1024, 1024, turnedMetal),
      aoMap: canvasTexture(256, 256, underCar(3.3)),
      aoMapIntensity: 1,
      color: '#cfd2d6',
      metalness: 0.6,
      roughness: 0.42,
      envMapIntensity: 0.5,
    }),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.004;
  disc.receiveShadow = true;
  room.add(disc);
  const ringMat = new MeshBasicMaterial({ color: ringColour, toneMapped: false, transparent: true });
  const ring = new Mesh(new RingGeometry(3.3, 3.37, 160), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.007;
  room.add(ring);
  const glowMat = new MeshBasicMaterial({
    map: canvasTexture(512, 512, glowRing(3.335 / 4.2)),
    color: ringColour,
    transparent: true,
    opacity: 0.55,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const glow = new Mesh(new PlaneGeometry(8.4, 8.4), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.006;
  room.add(glow);

  // Tool wall on the left: a run of black gloss cabinets, chrome pulls, a lit worktop and a pegboard.
  const cab = new MeshStandardMaterial({ color: '#0e0f11', metalness: 0.5, roughness: 0.25 });
  const top = new MeshStandardMaterial({ color: '#3a2a1e', metalness: 0, roughness: 0.55 });
  const wx = -ROOM_X + 0.4;
  for (let i = 0; i < 6; i += 1) {
    const z = -3.75 + i * 0.75;
    room.add(box(0.7, 0.95, 0.72, cab, wx, 0.5, z));
    for (let k = 0; k < 4; k += 1) room.add(box(0.02, 0.02, 0.5, chrome, wx + 0.36, 0.2 + k * 0.22, z));
  }
  room.add(box(0.78, 0.05, 4.6, top, wx, 1.0, -1.88));
  room.add(box(0.02, 0.02, 4.5, stripMat, wx + 0.38, 0.97, -1.88));
  const peg = new MeshStandardMaterial({ color: '#1b1d20', metalness: 0.3, roughness: 0.6 });
  room.add(box(0.03, 1.3, 4.6, peg, -ROOM_X + 0.03, 1.85, -1.88));
  const toolMat = new MeshStandardMaterial({ color: '#b5babd', metalness: 0.9, roughness: 0.25 });
  for (let i = 0; i < 14; i += 1) {
    const len = 0.18 + (i % 4) * 0.06;
    const t = box(0.02, len, 0.04, toolMat, -ROOM_X + 0.07, 1.95 - (i % 2) * 0.35, -3.9 + i * 0.3);
    t.rotation.x = (i % 3) * 0.15 - 0.15;
    room.add(t);
  }

  // Tyre rack on the brand wall's right: wheels on show.
  const rackMat = new MeshStandardMaterial({ color: '#202225', metalness: 0.7, roughness: 0.4 });
  room.add(box(2.6, 0.05, 0.3, rackMat, 4.4, 1.0, -ROOM_Z + 0.2));
  room.add(box(2.6, 0.05, 0.3, rackMat, 4.4, 2.05, -ROOM_Z + 0.2));
  [[3.6, 1.45], [4.4, 1.45], [5.2, 1.45], [3.6, 2.5], [4.4, 2.5], [5.2, 2.5]].forEach(([x, y]) => {
    const t = tyre(0.4, 0.26);
    t.position.set(x, y, -ROOM_Z + 0.25);
    room.add(t);
  });

  // Join the room's pieces by material: a few dozen draw calls instead of hundreds.
  room.updateMatrixWorld(true);
  mergeByMaterial(room, room, new Set([mark, ring, glow, disc, floor]));
  room.traverse((o) => {
    if (o.isMesh && o !== floor && o !== disc && o !== glow && o !== ring && o !== mark) o.receiveShadow = true;
  });
  return { hexMat, stripMat, ringMat, glowMat, mark };
}

// ── night mode: headlights and the LED bar ─────────────────────────────────

/** A soft round flare. */
function flare(g, w, h) {
  g.clearRect(0, 0, w, h);
  const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,248,230,0.85)');
  grad.addColorStop(0.45, 'rgba(255,236,200,0.25)');
  grad.addColorStop(1, 'rgba(255,236,200,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

/** Bright at the lamp, gone by the far end (a beam's alpha along its length). */
function beamFade(g, w, h) {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.35, '#6a6a6a');
  grad.addColorStop(1, '#000000');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

const LAMP_WARM = '#fff1d6';

/**
 * The lamps that come on in night mode, in the car body's space (they rise with a
 * lift kit): two headlight beams with flares and spotlights that throw light on
 * the floor ahead, and a wide beam from the LED bar when the roll bar carries it.
 * A beam is a faint additive cone, bright at the lamp and fading out. Everything
 * starts hidden; setLevel(0–1) fades it in. Kept out of the picture (and out of
 * the shader's light count) while off, so day mode costs nothing extra.
 */
function buildLamps(f) {
  const rig = new Group();
  rig.visible = false;
  const flareTex = canvasTexture(128, 128, flare);
  const fadeTex = canvasTexture(4, 128, beamFade);
  const beamMat = new MeshBasicMaterial({
    color: LAMP_WARM,
    alphaMap: fadeTex,
    transparent: true,
    opacity: 0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
  });
  const flareMat = new SpriteMaterial({ map: flareTex, color: LAMP_WARM, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  const cone = (len, radius) => {
    const g = new ConeGeometry(radius, len, 40, 1, true);
    g.translate(0, -len / 2, 0); // the tip at the lamp
    g.rotateZ(Math.PI / 2); // opening forward (+X)
    return new Mesh(g, beamMat);
  };
  const spots = [];
  const spot = (x, y, z, aim, angle) => {
    const light = new SpotLight(LAMP_WARM, 0, 16, angle, 0.65, 1.1);
    light.position.set(x, y, z);
    light.target.position.set(x + aim[0], y + aim[1], z + aim[2]);
    rig.add(light, light.target);
    spots.push(light);
    return light;
  };
  [1, -1].forEach((side) => {
    const z = side * f.headZ;
    const b = cone(7, 1.05);
    b.position.set(f.headX, f.headY, z);
    b.rotation.set(0, -side * 0.05, -0.07);
    const glow = new Sprite(flareMat);
    glow.scale.setScalar(0.55);
    glow.position.set(f.headX + 0.06, f.headY, z);
    rig.add(b, glow);
    spot(f.headX, f.headY, z, [6, -0.95, side * 0.35], 0.42);
  });
  // The LED bar on the roll bar: one wide beam over the cab.
  const bar = group();
  const barBeam = cone(8, 2.3);
  barBeam.scale.set(1, 0.45, 1); // flatter than tall, like a light bar's spread
  barBeam.rotation.z = -0.1;
  const barX = f.cabBack - 0.1;
  const barY = f.roof + 0.05;
  barBeam.position.set(barX, barY, 0);
  const barGlow = new Sprite(flareMat);
  barGlow.scale.set(1.6, 0.35, 1);
  barGlow.position.set(barX + 0.08, barY, 0);
  bar.add(barBeam, barGlow);
  rig.add(bar);
  const barSpot = spot(barX, barY, 0, [7, -1.6, 0], 0.62);

  return {
    node: rig,
    /** 0 = lamps off, 1 = full; `withBar` lights the LED bar too. */
    setLevel(level, withBar) {
      rig.visible = level > 0.001;
      beamMat.opacity = 0.17 * level;
      flareMat.opacity = level;
      bar.visible = withBar;
      spots.forEach((l) => {
        l.intensity = (l === barSpot ? (withBar ? 26 : 0) : 22) * level;
      });
    },
  };
}

// ── scene ───────────────────────────────────────────────────────────────────

const TARGET_Y = PLINTH_H + 0.95;
/** Camera distance of the opening view; FOCUS distances are shares of it. Inside the room on every side. */
const START_DISTANCE = 7.6;
/** Half the car's width on screen in the three-quarter view it opens in. */
const CAR_HALF_SPAN = 3.0;

/** Camera position for a FOCUS entry: turn from the car's front (+X) towards its right (+Z). */
function focusPosition([turn, polar, share]) {
  const sph = new Spherical(START_DISTANCE * share, polar, Math.PI / 2 - turn);
  return new Vector3().setFromSpherical(sph).add(new Vector3(0, TARGET_Y, 0));
}

function start() {
  const canvas = document.getElementById('c');
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch {
    post({ type: 'error', message: 'webgl-unavailable' });
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); // see pace()
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  // Nothing that casts a shadow moves when the camera turns, so the shadow map is
  // redrawn only when the car or its parts change (shadowsStale), not every frame.
  renderer.shadowMap.autoUpdate = false;
  let shadowsStale = true;

  const scene = new Scene();
  scene.background = new Color('#0d0d0f');
  scene.fog = new Fog('#0d0d0f', 13, 26);

  const camera = new PerspectiveCamera(40, 1, 0.1, 80);
  camera.position.copy(focusPosition(FOCUS.paint));

  // The studio's reflection map is what the paint, glass and chrome mirror.
  const ENV_LEVEL = 1.0;
  scene.environment = studioEnvironment(renderer);
  scene.environmentIntensity = ENV_LEVEL;
  const HEMI_LEVEL = 0.4;
  const hemi = new HemisphereLight('#d8e2ff', '#1a1412', HEMI_LEVEL);
  scene.add(hemi);
  // The hexagon ceiling as light: one shadow-casting key straight down on the car,
  // a low fill from the front, and a cool rim from behind. Four lights in all.
  const KEY_LEVEL = 2.2;
  const key = new DirectionalLight('#f3f6ff', KEY_LEVEL);
  key.position.set(1.5, 9, 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -5;
  key.shadow.radius = 6;
  key.shadow.bias = -0.0005;
  scene.add(key);
  const FILL_LEVEL = 0.5;
  const fill = new DirectionalLight('#ffffff', FILL_LEVEL);
  fill.position.set(6, 2.2, 3);
  const RIM_LEVEL = 0.9;
  const rim = new DirectionalLight('#9fb8ff', RIM_LEVEL);
  rim.position.set(-6, 3, -6);
  scene.add(fill, rim);
  const studio = buildGarage(scene);

  /**
   * The opening: the studio powers up — the hexagon ceiling flickers on, the room
   * fills with light, the turntable ring glows — while the camera sweeps in from a
   * low angle to the opening view. Off when the phone asks for reduced motion.
   */
  const INTRO_S = 3.2;
  let intro = cfg.still ? null : { t: 0, camera: true };
  const introFrom = focusPosition([1.95, 1.42, 1.18]);
  const introTo = focusPosition(FOCUS.paint);
  if (intro) camera.position.copy(introFrom);
  // Flicker: the ceiling's on/off steps as the starter catches.
  const FLICKER = [[0.06, 0.1], [0.15, 0.2], [0.23, 1]];
  const ease = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Night mode (0 = studio lights, 1 = lights down, the car's own lamps on), eased.
  let night = 0;
  let nightTarget = 0;
  /** Room light for opening time t (0–1; 1 once open) and the night level. */
  function lightLevels(t) {
    const hexOn = FLICKER.some(([a, b]) => t >= a && t < b) ? 1 : 0.04;
    const room = (0.12 + 0.88 * ease(0.22, 0.6, t)) * (1 - 0.82 * night);
    const ringOn = ease(0.45, 0.7, t);
    studio.hexMat.color.setScalar(hexOn * (1 - 0.8 * night));
    studio.stripMat.color.set('#dfe8ff').multiplyScalar(ease(0.3, 0.55, t) * (1 - 0.7 * night));
    studio.ringMat.opacity = ringOn;
    studio.glowMat.opacity = 0.55 * ringOn;
    studio.mark.material.opacity = ease(0.5, 0.8, t);
    scene.environmentIntensity = ENV_LEVEL * Math.max(0.06, room * (hexOn > 0.5 ? 1 : 0.4));
    hemi.intensity = HEMI_LEVEL * room;
    key.intensity = KEY_LEVEL * room * (hexOn > 0.5 ? 1 : 0.3);
    fill.intensity = FILL_LEVEL * room;
    rim.intensity = RIM_LEVEL * room * (1 + night); // keep the car's outline at night
  }
  if (intro) lightLevels(0);

  // A soft dark patch under the car, so it sits on the floor rather than floating.
  const contact = new Mesh(
    new PlaneGeometry(6.8, 3.3),
    new MeshBasicMaterial({
      map: canvasTexture(256, 128, (g, w, h) => {
        const grad = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
        // Dark right under the car: the car hides the ceiling light from the floor there.
        grad.addColorStop(0, 'rgba(0,0,0,0.96)');
        grad.addColorStop(0.6, 'rgba(0,0,0,0.78)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.setTransform(1, 0, 0, h / w, 0, 0);
        g.fillStyle = grad;
        g.fillRect(0, 0, w, w);
      }),
      transparent: true,
      depthWrite: false,
    }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.008;
  // After the turntable's glow, whatever the camera angle.
  contact.renderOrder = 2;
  scene.add(contact);

  // The car, standing on the plinth. Its body and wheels arrive in showCar():
  // the real model when the app sends one, else the code-drawn sample.
  const car = new Group();
  car.position.y = PLINTH_H;
  scene.add(car);
  let body = new Group();
  let wheels = [];
  let fit = DRAWN_FIT;
  let models = {};
  let stock = {};
  let carShown = false;
  let lamps = null;
  // Before/after: the car as it left the factory (fitted parts hidden, stock pieces back).
  let stockView = false;
  let wanted = new Set();

  function showCar(next) {
    body = next.body;
    wheels = next.wheels;
    fit = next.fit;
    models = next.models || {};
    stock = next.stock || {};
    car.add(body);
    lamps = buildLamps(fit);
    body.add(lamps.node);
    // Build night mode's shaders now, behind the loading cover, so the first switch to
    // night does not stall a frame while the phone compiles them.
    lamps.node.visible = true;
    try {
      renderer.compile(scene, camera);
    } catch {
      /* compiled on first use instead */
    }
    lamps.setLevel(night, fitted.has('roll-bar'));
    // Wheels hang off the car, not the body, so the lift kit can raise the body over them.
    wheels.forEach((w) => car.attach(w));
    paint.color.set(currentPaint);
    carShown = true;
    shadowsStale = true;
    // Parts asked for before the car arrived are fitted now.
    const keys = [...fitted.keys()];
    fitted.clear();
    setParts(keys);
    // Drawn at once, not on the next animation frame (which a just-opened view may hold back).
    draw();
  }

  function showDrawnCar() {
    if (carShown) return;
    const drawn = [buildWheel(AXLE_F, WHEEL_Z), buildWheel(AXLE_F, -WHEEL_Z), buildWheel(AXLE_R, WHEEL_Z), buildWheel(AXLE_R, -WHEEL_Z)];
    drawn.forEach((w) => { w.userData.r = WHEEL_R; });
    showCar({ body: buildBody(), wheels: drawn, fit: DRAWN_FIT });
  }

  const spec = cfg.model ? MODELS[cfg.car] : null;
  const chunks = [];
  let modelTimer = 0;

  function loadModel(bytes) {
    if (carShown || !spec) return;
    clearTimeout(modelTimer);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
      (gltf) => {
        try {
          showCar(placeModel(gltf, spec));
        } catch (err) {
          modelFailed(err);
        }
      },
      (err) => modelFailed(err),
    );
  }

  function modelFailed(err) {
    clearTimeout(modelTimer);
    post({ type: 'model-failed', message: String((err && err.message) || err || 'unknown').slice(0, 200) });
    showDrawnCar();
  }

  /** Piece i (0-based) of n of the model, base64. The last piece starts the load. */
  function modelChunk(i, n, text) {
    if (carShown || !spec || typeof text !== 'string' || !(n > 0) || i < 0 || i >= n) return;
    chunks[i] = text;
    if (chunks.filter((c) => typeof c === 'string').length < n) return;
    try {
      loadModel(base64Bytes(chunks.join('')));
    } catch (err) {
      modelFailed(err);
    }
    chunks.length = 0;
  }

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, TARGET_Y, 0);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 4.2;
  controls.maxDistance = START_DISTANCE + 0.3; // never through a wall
  // Highest the camera may go: just under the ducts and strip lights.
  controls.minPolarAngle = Math.acos((ROOM_H - 0.8 - TARGET_Y) / controls.maxDistance);
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  // Slow turntable spin — after the opening sweep, until the customer takes over.
  controls.autoRotate = !cfg.still && !intro;
  controls.autoRotateSpeed = 0.7;
  let touched = false;
  // The moment the customer takes hold of the car, it is theirs to turn.
  controls.addEventListener('start', () => {
    touched = true;
    stopTour();
    if (intro) intro.camera = false;
    controls.autoRotate = false;
    glide = null;
  });

  // Camera glide to the chosen part (see FOCUS). Cancelled the moment the customer drags.
  let glide = null;
  function focus(key) {
    const preset = FOCUS[key];
    if (!preset) return;
    const to = [preset[0], Math.max(preset[1], controls.minPolarAngle), preset[2]];
    if (intro) intro.camera = false;
    touched = true;
    controls.autoRotate = false;
    const end = focusPosition(to);
    if (cfg.still) {
      camera.position.copy(end);
      controls.update();
      redraw();
      return;
    }
    const from = new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const goal = new Spherical().setFromVector3(end.sub(controls.target));
    // Turn the short way round.
    let dTheta = goal.theta - from.theta;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    glide = { from, dTheta, goal, t: 0 };
    redraw();
  }

  // Fitted parts, by slot key. `fit` eases 0 → 1 so a new part grows into place.
  const fitted = new Map();
  let currentPaint = cfg.paint || '#a3151c';
  let lift = 0;
  let liftTarget = 0;
  let insetTop = Number(cfg.insetTop) || 0;
  let insetBottom = Number(cfg.insetBottom) || 0;
  let dirty = true;
  let ready = false;
  let last = performance.now();

  function setParts(keys) {
    const want = new Set(Array.isArray(keys) ? keys : []);
    wanted = want;
    liftTarget = want.has(LIFT_KEY) && !stockView ? 1 : 0;
    if (!carShown) {
      // Remembered (not built) until there is a car body to fit them on.
      fitted.clear();
      want.forEach((k) => fitted.set(k, null));
      return;
    }
    Object.entries(stock).forEach(([k, meshes]) => meshes.forEach((m) => {
      m.visible = stockView || !want.has(k);
    }));
    fitted.forEach((entry, k) => {
      if (!want.has(k)) {
        body.remove(entry.node);
        fitted.delete(k);
      }
    });
    want.forEach((k) => {
      const build = partBuilder(k, models);
      if (!build || fitted.has(k)) return;
      // Wrapped, so the drop-in below moves the wrapper and never the part's own placement.
      const node = group(build(fit));
      // A new part drops into place from just above.
      node.position.y = cfg.still ? 0 : PART_DROP;
      node.visible = !stockView;
      body.add(node);
      fitted.set(k, { node, fit: cfg.still ? 1 : 0 });
    });
    if (lamps) lamps.setLevel(night, fitted.has('roll-bar'));
    shadowsStale = true;
    redraw();
  }

  /** { night, stock }: lights down with the car's lamps on; the stock car (before) vs the build (after). */
  function setView(view) {
    const v = view && typeof view === 'object' ? view : {};
    nightTarget = v.night === true ? 1 : 0;
    const nextStock = v.stock === true;
    if (nextStock !== stockView) {
      stockView = nextStock;
      if (carShown) {
        fitted.forEach((entry) => {
          if (entry) entry.node.visible = !stockView;
        });
        Object.entries(stock).forEach(([k, meshes]) => meshes.forEach((m) => {
          m.visible = stockView || !wanted.has(k);
        }));
      }
      liftTarget = wanted.has(LIFT_KEY) && !stockView ? 1 : 0;
      shadowsStale = true;
    }
    redraw();
  }

  // ── tap a part on the car → the app opens that part's list ──
  const ray = new Raycaster();
  let downAt = null;
  canvas.addEventListener('pointerdown', (e) => {
    downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvas.addEventListener('pointerup', (e) => {
    const d = downAt;
    downAt = null;
    // A tap, not a drag or a long press.
    if (!d || !carShown || stockView || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || performance.now() - d.t > 450) return;
    const rect = canvas.getBoundingClientRect();
    const at = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(at, camera);
    const nodes = [];
    fitted.forEach((entry, k) => {
      if (entry) nodes.push([entry.node, k]);
    });
    // The car body is tested too, so a part hidden behind it is not picked through it.
    // (A raycast ignores visibility: hidden pieces and the night-mode beams are skipped by hand.)
    const shown = (o) => {
      for (let p = o; p; p = p.parent) if (!p.visible || (lamps && p === lamps.node)) return false;
      return true;
    };
    const hit = ray.intersectObject(body, true).find((h) => shown(h.object));
    if (!hit) return;
    // Which fitted part the hit piece belongs to (none: the customer tapped the car itself).
    for (let o = hit.object; o; o = o.parent) {
      const found = nodes.find(([n]) => n === o);
      if (found) {
        post({ type: 'pick', key: found[1] });
        return;
      }
    }
  });

  // ── tour: the camera glides from part to part, then back to the opening view ──
  const TOUR_DWELL_S = 2.4;
  let tour = null;
  function startTour(keys) {
    const stops = (Array.isArray(keys) ? keys : []).filter((k) => typeof k === 'string' && FOCUS[k]);
    if (!stops.length) return;
    tour = { stops: [...stops, 'paint'], i: 0, wait: 0 };
    focus(tour.stops[0]);
  }
  function stopTour() {
    if (!tour) return;
    tour = null;
    post({ type: 'tour-end' });
  }

  function setPaint(hex) {
    try {
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
      currentPaint = hex;
      paint.color.set(hex);
      redraw();
    } catch {
      /* an unknown colour string leaves the paint as it was */
    }
  }

  /** Share of the screen (0–0.8) the app's own controls cover at the top and bottom. */
  function setInsets(top, bottom) {
    const clamp = (v) => Math.max(0, Math.min(0.8, Number(v) || 0));
    insetTop = clamp(top);
    insetBottom = clamp(bottom);
    resize();
    if (ready) draw();
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    // The car is framed in the part of the screen the app leaves free, and the
    // picture is slid so its centre sits in the middle of that free part.
    const free = Math.max(0.2, 1 - insetTop - insetBottom);
    camera.aspect = w / Math.max(1, h);
    const halfV = Math.max(Math.tan((34 * Math.PI) / 360), CAR_HALF_SPAN / (START_DISTANCE * camera.aspect), 1.5 / (START_DISTANCE * free));
    camera.fov = Math.min(78, (Math.atan(halfV) * 360) / Math.PI);
    camera.setViewOffset(w, h, 0, Math.round((h * (insetBottom - insetTop)) / 2), w, h);
    camera.updateProjectionMatrix();
    dirty = true;
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (glide) {
      glide.t = Math.min(1, glide.t + dt / 0.9);
      const e = glide.t < 0.5 ? 4 * glide.t ** 3 : 1 - (-2 * glide.t + 2) ** 3 / 2;
      const sph = new Spherical(
        glide.from.radius + (glide.goal.radius - glide.from.radius) * e,
        glide.from.phi + (glide.goal.phi - glide.from.phi) * e,
        glide.from.theta + glide.dTheta * e,
      );
      camera.position.setFromSpherical(sph).add(controls.target);
      if (glide.t >= 1) glide = null;
    }
    let moving = controls.update() || glide !== null;
    // The opening runs once the car is on stage (behind the app's loading cover till then).
    if (intro && carShown) {
      intro.t = Math.min(1, intro.t + dt / INTRO_S);
      lightLevels(intro.t);
      if (intro.camera) {
        const e = ease(0.18, 1, intro.t);
        const from = new Spherical().setFromVector3(introFrom.clone().sub(controls.target));
        const to = new Spherical().setFromVector3(introTo.clone().sub(controls.target));
        let dTheta = to.theta - from.theta;
        dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
        camera.position.setFromSpherical(new Spherical(from.radius + (to.radius - from.radius) * e, from.phi + (to.phi - from.phi) * e, from.theta + dTheta * e)).add(controls.target);
      }
      if (intro.t >= 1) {
        intro = null;
        controls.autoRotate = !cfg.still && !touched;
      }
      moving = true;
    }
    if (Math.abs(lift - liftTarget) > 0.001) {
      lift += (liftTarget - lift) * Math.min(1, dt * 6);
      moving = true;
      shadowsStale = true;
    } else if (lift !== liftTarget) {
      lift = liftTarget;
      moving = true;
      shadowsStale = true;
    }
    if (night !== nightTarget) {
      night += Math.sign(nightTarget - night) * Math.min(Math.abs(nightTarget - night), dt * 1.6);
      lightLevels(intro ? intro.t : 1);
      if (lamps) lamps.setLevel(night, fitted.has('roll-bar'));
      moving = true;
    }
    if (tour && !glide) {
      tour.wait += dt;
      if (tour.wait >= (tour.stops[tour.i] === 'paint' ? 0 : TOUR_DWELL_S)) {
        tour.i += 1;
        tour.wait = 0;
        if (tour.i >= tour.stops.length) stopTour();
        else focus(tour.stops[tour.i]);
      }
    }
    const wheelScale = 1 + (LIFT_WHEEL - 1) * lift;
    let wheelR = WHEEL_R;
    wheels.forEach((w) => {
      wheelR = w.userData.r;
      w.scale.set(wheelScale, wheelScale, 1);
      w.position.y = wheelR * wheelScale;
    });
    body.position.y = LIFT_BODY * lift + wheelR * (wheelScale - 1);

    fitted.forEach((entry) => {
      if (entry && entry.fit < 1) {
        entry.fit = Math.min(1, entry.fit + dt * 4);
        const e = 1 - Math.pow(1 - entry.fit, 3);
        entry.node.position.y = PART_DROP * (1 - e);
        moving = true;
        shadowsStale = true;
      }
    });

    // Draw only when something changed: an idle garage costs no battery.
    if (dirty || moving) {
      draw();
      pace(dt);
    } else {
      paceGap();
    }
    requestAnimationFrame(frame);
  }

  // Resolution that keeps up. While the picture is moving, the time between
  // frames is watched: a phone that cannot hold ~40 fps steps down in sharpness
  // (never below 1 pixel per CSS pixel), and steps back up after a long smooth run.
  const MAX_RATIO = Math.min(window.devicePixelRatio || 1, 2);
  let ratio = MAX_RATIO;
  let paceSum = 0;
  let paceN = 0;
  let smoothRun = 0;
  let prevDrawn = false;
  function pace(dt) {
    // The first frame after a pause measures the pause, not the drawing.
    if (!prevDrawn) {
      prevDrawn = true;
      return;
    }
    paceSum += dt;
    paceN += 1;
    if (paceN < 20) return;
    const avg = paceSum / paceN;
    paceSum = 0;
    paceN = 0;
    if (avg > 1 / 40 && ratio > 1) {
      setRatio(Math.max(1, ratio - 0.25));
      smoothRun = 0;
    } else if (avg < 1 / 55) {
      smoothRun += 1;
      if (smoothRun >= 6 && ratio < MAX_RATIO) {
        setRatio(Math.min(MAX_RATIO, ratio + 0.25));
        smoothRun = 0;
      }
    } else {
      smoothRun = 0;
    }
  }
  function paceGap() {
    prevDrawn = false;
  }
  function setRatio(r) {
    ratio = r;
    renderer.setPixelRatio(r);
    resize();
  }

  /** Show a change at once (after the first picture), without waiting for a frame. */
  function redraw() {
    dirty = true;
    if (ready) draw();
  }

  function draw() {
    if (shadowsStale) {
      renderer.shadowMap.needsUpdate = true;
      shadowsStale = false;
    }
    renderer.render(scene, camera);
    dirty = false;
    // "ready" lifts the app's loading cover, so it waits for the car itself.
    if (!ready && carShown) {
      ready = true;
      post({ type: 'ready' });
    }
  }

  window.addEventListener('resize', resize);
  // A focus from the app (the customer picked a slot) ends a tour; the tour's own glides do not.
  const focusFromApp = (key) => {
    stopTour();
    focus(key);
  };
  window.showroom = { setParts, setPaint, setInsets, focus: focusFromApp, setView, tour: startTour, modelChunk, modelFailed: () => modelFailed('app-could-not-read') };
  // The web preview (an iframe) is driven by postMessage instead of injected script.
  window.addEventListener('message', (ev) => {
    let msg = ev.data;
    try {
      if (typeof msg === 'string') msg = JSON.parse(msg);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'parts') setParts(msg.parts);
    if (msg.type === 'paint') setPaint(msg.paint);
    if (msg.type === 'insets') setInsets(msg.top, msg.bottom);
    if (msg.type === 'focus' && typeof msg.key === 'string') focusFromApp(msg.key);
    if (msg.type === 'view') setView(msg.view);
    if (msg.type === 'tour') startTour(msg.keys);
    if (msg.type === 'model' && msg.bytes instanceof ArrayBuffer) loadModel(new Uint8Array(msg.bytes));
    if (msg.type === 'model-failed') modelFailed('app-could-not-read');
  });

  resize();
  setParts(cfg.parts || []);
  if (spec) {
    modelTimer = setTimeout(() => modelFailed('timeout'), MODEL_WAIT_MS);
    post({ type: 'want-model' });
  } else {
    showDrawnCar();
  }
  // The first picture is drawn right away rather than on the next animation
  // frame: a browser may hold animation frames back (a throttled or just-opened
  // view), and the customer should never look at an empty stage meanwhile.
  draw();
  requestAnimationFrame(frame);
}

start();
