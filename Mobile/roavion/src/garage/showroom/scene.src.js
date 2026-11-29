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
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  Scene,
  Shape,
  Spherical,
  SphereGeometry,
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
// Metallic base under a thick clear coat, like factory paint.
const paint = new MeshPhysicalMaterial({ color: cfg.paint || '#a3151c', metalness: 0.4, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.03 });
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
    // The source file is matte everywhere (roughness 1, no metal), which reads as
    // a toy. Real finishes by material name; anything else still fully matte
    // gets satin (SATIN), as car plastics, rubber and cloth are.
    finish: {
      'wheel_rf.0': { color: '#a7abae', metalness: 0.85, roughness: 0.26 }, // alloy wheels
      'wheel_rf.1': { color: '#161616', roughness: 0.7 }, // tyre inners, brakes
      'wheel_rf.5': { roughness: 0.85 }, // tread and sidewalls
      'hilux_mb01.6': { color: '#1d1f21', roughness: 0.5 }, // arch trim the source left plain white
      'hilux_mb05.1': { roughness: 0.5 },
      'hilux_mb05.5': { roughness: 0.45 },
      'hilux_mb05.13': { roughness: 0.5 },
      'hilux_headlight.0': { roughness: 0.1 },
    },
  },
};

/** Roughness given to the model's other fully matte surfaces (trim, rubber, cloth). */
const SATIN = 0.68;

/** Waiting longer than this for the app to send the model shows the drawn car. */
const MODEL_WAIT_MS = 60000; // the app retries a slow download for a while first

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
        // Dark tinted glass with a mirror-sharp surface.
        m.color.set('#0a0f10');
        m.opacity = 0.8;
        m.metalness = 0.15;
        m.roughness = 0;
        m.envMapIntensity = 1.3;
        m.transparent = true;
      } else if (spec.finish && spec.finish[m.name]) {
        const f = spec.finish[m.name];
        if (f.color) m.color.set(f.color);
        if (f.metalness !== undefined) m.metalness = f.metalness;
        m.roughness = f.roughness;
      } else if (spec.finish && m.isMeshStandardMaterial && m.roughness >= 0.99 && m.metalness === 0) {
        m.roughness = SATIN;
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
// A bright, classic Indian workshop, in the spirit of a brand's display garage:
// red brick and walnut, a timber ceiling with rows of dome lamps over the car, a
// polished tile floor, a teak display deck, a rolling shutter with a marigold
// garland, a customer lounge, posters, a tool bench and tyres.

const ROOM_X = 8.5; // half the room's width (along the car)
const ROOM_Z = 8.5; // half its depth
const ROOM_H = 5.0;
const PLINTH_H = 0.16; // the teak display deck the car stands on

/** The display deck: a rounded rectangle round the car's footprint. */
const DECK_L = 6.6;
const DECK_W = 3.4;
const DECK_R = 0.32;

/** Dome lamps over the deck: rows along the car and across it, shade rim height.
 * Hung high, above the highest the camera goes, so they frame the view and never block it. */
const LAMP_XS = [-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6];
const LAMP_ZS = [-1.6, 0, 1.6];
const LAMP_Y = 4.28;
const LAMP_R = 0.21;

/** Warm bulbs and cool tube lights, as their full-on colours. */
const BULB = '#fff1d6';
const TUBE = '#f1f6ff';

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

/** Fine grain over a whole picture (wraps cleanly: single pixels). */
function speckle(g, w, h, seed, count, dark, light) {
  const rand = rng(seed);
  for (let i = 0; i < count; i += 1) {
    g.fillStyle = rand() < 0.5 ? `rgba(0,0,0,${dark * rand()})` : `rgba(255,255,255,${light * rand()})`;
    g.fillRect(Math.floor(rand() * w), Math.floor(rand() * h), 1 + Math.floor(rand() * 2), 1);
  }
}

/** Red brick in stretcher bond, 8 bricks across and 24 courses: 2 m × 2 m of wall. */
function brickWall(g, w, h) {
  const rand = rng(5);
  g.fillStyle = '#b9b0a2';
  g.fillRect(0, 0, w, h);
  const across = 8;
  const rows = 24;
  const bw = w / across;
  const bh = h / rows;
  // One colour per brick, by its place in the course, so a brick cut by the
  // texture's edge is the same brick on both sides of the seam.
  const tone = Array.from({ length: rows * across }, () => {
    const burnt = rand() < 0.12;
    const r = burnt ? 92 + rand() * 20 : 132 + rand() * 30;
    return [r, r * (0.46 + rand() * 0.06), r * (0.36 + rand() * 0.05)];
  });
  for (let row = 0; row < rows; row += 1) {
    const off = row % 2 ? bw / 2 : 0;
    for (let i = -1; i <= across; i += 1) {
      const [r, gr, b] = tone[row * across + ((i % across) + across) % across];
      const x = i * bw + off + 3;
      const y = row * bh + 3;
      g.fillStyle = `rgb(${r | 0},${gr | 0},${b | 0})`;
      g.fillRect(x, y, bw - 6, bh - 6);
      g.fillStyle = 'rgba(255,240,220,0.10)';
      g.fillRect(x, y, bw - 6, 2);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fillRect(x, y + bh - 9, bw - 6, 3);
    }
  }
  speckle(g, w, h, 6, 14000, 0.28, 0.12);
}

/** Lime-washed plaster, faintly mottled. */
function plasterWall(g, w, h) {
  const rand = rng(9);
  g.fillStyle = '#ebe3d4';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i += 1) {
    const x = rand() * w;
    const y = rand() * h;
    const r = 20 + rand() * 70;
    const a = 0.03 + rand() * 0.04;
    const tint = rand() < 0.5 ? `rgba(160,140,110,${a})` : `rgba(255,255,255,${a})`;
    // Drawn on every side of the edge it crosses, so the repeat has no seam.
    for (const dx of [-w, 0, w]) {
      for (const dy of [-h, 0, h]) {
        const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        grad.addColorStop(0, tint);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grad;
        g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  }
  speckle(g, w, h, 10, 6000, 0.1, 0.08);
}

/** Polished dark-grey vitrified tiles, 60 cm: 2 × 2 tiles per repeat. */
function tileFloor(g, w, h) {
  const rand = rng(17);
  const n = 2;
  const s = w / n;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const v = 70 + rand() * 8;
      g.fillStyle = `rgb(${v | 0},${v | 0},${(v - 2) | 0})`;
      g.fillRect(i * s, j * s, s, s);
    }
  }
  speckle(g, w, h, 18, 5000, 0.08, 0.06);
  // Grout, split across the texture's edges so the lines meet in the repeat.
  g.fillStyle = '#3e3d3a';
  for (let k = 0; k <= n; k += 1) {
    g.fillRect(k * s - 1.5, 0, 3, h);
    g.fillRect(0, k * s - 1.5, w, 3);
  }
}

/** Teak planks with grain, running along the car: 2 m × 0.6 m (four planks). */
function teakDeck(g, w, h) {
  const rand = rng(31);
  const planks = 4;
  const ph = h / planks;
  for (let p = 0; p < planks; p += 1) {
    let x = -rand() * 300;
    while (x < w) {
      const len = 340 + rand() * 420;
      const v = 0.85 + rand() * 0.25;
      g.fillStyle = `rgb(${(150 * v) | 0},${(96 * v) | 0},${(56 * v) | 0})`;
      g.fillRect(x, p * ph, len, ph);
      for (let k = 0; k < 14; k += 1) {
        g.strokeStyle = `rgba(60,30,10,${0.08 + rand() * 0.12})`;
        g.lineWidth = 0.6 + rand() * 1.2;
        g.beginPath();
        const y0 = p * ph + rand() * ph;
        g.moveTo(x, y0);
        for (let s = 0; s <= len; s += 40) g.lineTo(x + s, y0 + Math.sin((s + k * 37) / 90) * 2.5);
        g.stroke();
      }
      g.fillStyle = 'rgba(30,14,4,0.55)';
      g.fillRect(x, p * ph, 2, ph); // end joint
      x += len;
    }
    g.fillStyle = 'rgba(30,14,4,0.6)';
    g.fillRect(0, p * ph, w, 2); // gap between planks
  }
}

/** A galvanised rolling shutter, slats and a lock at the foot. */
function rollingShutter(g, w, h) {
  const rand = rng(41);
  g.fillStyle = '#9da2a4';
  g.fillRect(0, 0, w, h);
  const slat = 14;
  for (let y = 0; y < h; y += slat) {
    const grad = g.createLinearGradient(0, y, 0, y + slat);
    grad.addColorStop(0, 'rgba(255,255,255,0.35)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.05)');
    grad.addColorStop(0.8, 'rgba(0,0,0,0.18)');
    grad.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = grad;
    g.fillRect(0, y, w, slat);
  }
  for (let i = 0; i < 40; i += 1) {
    g.fillStyle = `rgba(80,70,60,${0.03 + rand() * 0.05})`;
    g.fillRect(rand() * w, 0, 2 + rand() * 8, h);
  }
  g.fillStyle = '#5b6064';
  g.fillRect(0, h - 26, w, 26);
  g.fillStyle = '#2c2f31';
  g.fillRect(w / 2 - 14, h - 22, 28, 16);
}

/** Yellow and black hazard stripes. */
function hazard(g, w, h) {
  g.fillStyle = '#1b1b1b';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#e8b21a';
  const s = h;
  for (let x = -h; x < w + h; x += s * 2) {
    g.beginPath();
    g.moveTo(x, h);
    g.lineTo(x + s, h);
    g.lineTo(x + s + h, 0);
    g.lineTo(x + h, 0);
    g.closePath();
    g.fill();
  }
}

/** Walnut wainscot: upright tongue-and-groove boards, 1.2 m across (six boards). */
function woodPanel(g, w, h) {
  const rand = rng(53);
  const boards = 6;
  const bw = w / boards;
  for (let b = 0; b < boards; b += 1) {
    const v = 0.85 + rand() * 0.2;
    g.fillStyle = `rgb(${(88 * v) | 0},${(56 * v) | 0},${(34 * v) | 0})`;
    g.fillRect(b * bw, 0, bw, h);
    for (let k = 0; k < 10; k += 1) {
      g.strokeStyle = `rgba(30,16,6,${0.1 + rand() * 0.15})`;
      g.lineWidth = 0.6 + rand();
      g.beginPath();
      const x0 = b * bw + rand() * bw;
      g.moveTo(x0, 0);
      for (let y = 0; y <= h; y += 32) g.lineTo(x0 + Math.sin((y + k * 29) / 70) * 2, y);
      g.stroke();
    }
    g.fillStyle = 'rgba(15,8,3,0.7)';
    g.fillRect(b * bw, 0, 3, h); // groove
    g.fillStyle = 'rgba(255,230,200,0.08)';
    g.fillRect(b * bw + 3, 0, 2, h);
  }
}

/** A cotton dhurrie: indigo field, madder-red border, cream diamonds. */
function dhurrie(g, w, h) {
  g.fillStyle = '#7d2a22';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#e9dcc0';
  g.fillRect(14, 14, w - 28, h - 28);
  g.fillStyle = '#26365a';
  g.fillRect(24, 24, w - 48, h - 48);
  // Border teeth.
  g.fillStyle = '#e9dcc0';
  for (let x = 30; x < w - 30; x += 22) {
    g.beginPath();
    g.moveTo(x, 24);
    g.lineTo(x + 11, 36);
    g.lineTo(x + 22, 24);
    g.fill();
    g.beginPath();
    g.moveTo(x, h - 24);
    g.lineTo(x + 11, h - 36);
    g.lineTo(x + 22, h - 24);
    g.fill();
  }
  const diamond = (cx, cy, rx, ry, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(cx, cy - ry);
    g.lineTo(cx + rx, cy);
    g.lineTo(cx, cy + ry);
    g.lineTo(cx - rx, cy);
    g.fill();
  };
  diamond(w / 2, h / 2, w * 0.2, h * 0.3, '#e9dcc0');
  diamond(w / 2, h / 2, w * 0.13, h * 0.2, '#7d2a22');
  diamond(w / 2, h / 2, w * 0.06, h * 0.09, '#e0a640');
  [0.18, 0.82].forEach((u) => {
    diamond(w * u, h / 2, w * 0.07, h * 0.16, '#e0a640');
    diamond(w * u, h / 2, w * 0.035, h * 0.08, '#26365a');
  });
  speckle(g, w, h, 61, 9000, 0.12, 0.08);
}

/** The vintage petrol pump's dial face. */
function pumpFace(g, w, h) {
  g.fillStyle = '#f1e7d0';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#a3151c';
  g.fillRect(0, 0, w, h * 0.24);
  g.fillStyle = '#f1e7d0';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${Math.round(h * 0.14)}px ${SANS}`;
  g.fillText('PETROL', w / 2, h * 0.12);
  g.strokeStyle = '#1d1d1d';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(w / 2, h * 0.58, w * 0.3, 0, Math.PI * 2);
  g.stroke();
  for (let k = 0; k < 10; k += 1) {
    const a = Math.PI * 0.75 + (k / 9) * Math.PI * 1.5;
    g.beginPath();
    g.moveTo(w / 2 + Math.cos(a) * w * 0.22, h * 0.58 + Math.sin(a) * w * 0.22);
    g.lineTo(w / 2 + Math.cos(a) * w * 0.28, h * 0.58 + Math.sin(a) * w * 0.28);
    g.stroke();
  }
  g.strokeStyle = '#a3151c';
  g.beginPath();
  g.moveTo(w / 2, h * 0.58);
  g.lineTo(w / 2 + w * 0.18, h * 0.58 - w * 0.12);
  g.stroke();
  g.fillStyle = '#1d1d1d';
  g.font = `700 ${Math.round(h * 0.07)}px ${SANS}`;
  g.fillText('LITRES', w / 2, h * 0.9);
}

const SANS = "'Helvetica Neue', Arial, sans-serif";

/** The shop's signboard: painted in the brand's green, cream border, white letters. */
function signboard(g, w, h) {
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, new Color(ACCENT).lerp(new Color('#ffffff'), 0.12).getStyle());
  grad.addColorStop(1, new Color(ACCENT).multiplyScalar(0.7).getStyle());
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#efe3c8';
  g.lineWidth = 10;
  g.strokeRect(14, 14, w - 28, h - 28);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#ffffff';
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowOffsetY = 4;
  g.shadowBlur = 6;
  g.font = `800 ${Math.round(h * 0.4)}px ${SANS}`;
  if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.06)}px`;
  g.fillText('AUTOBACS', w / 2, h * 0.43);
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  g.fillStyle = '#f3c74a';
  g.fillRect(w * 0.2, h * 0.67, w * 0.6, 4);
  g.fillStyle = '#efe3c8';
  g.font = `600 ${Math.round(h * 0.11)}px ${SANS}`;
  if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.03)}px`;
  g.fillText('CAR ACCESSORIES  ·  FITMENT  ·  SERVICE', w / 2, h * 0.8);
}

/** Four posters side by side (one texture, so they draw as one mesh). */
const POSTERS = 4;
function posters(g, w, h) {
  const pw = w / POSTERS;
  const title = (text, y, size, colour) => {
    g.fillStyle = colour;
    g.textAlign = 'center';
    g.font = `800 ${size}px ${SANS}`;
    g.fillText(text, pw / 2, y);
  };
  const draw = [
    () => {
      // Sunset over the ghats, a pickup on the ridge.
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#f6b24a');
      sky.addColorStop(0.55, '#d8572c');
      sky.addColorStop(1, '#5a1f1a');
      g.fillStyle = sky;
      g.fillRect(0, 0, pw, h);
      g.fillStyle = '#ffe3a1';
      g.beginPath();
      g.arc(pw * 0.62, h * 0.36, 34, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#2b1312';
      g.beginPath();
      g.moveTo(0, h * 0.62);
      g.lineTo(pw * 0.3, h * 0.44);
      g.lineTo(pw * 0.55, h * 0.58);
      g.lineTo(pw * 0.8, h * 0.47);
      g.lineTo(pw, h * 0.56);
      g.lineTo(pw, h);
      g.lineTo(0, h);
      g.fill();
      g.fillRect(pw * 0.26, h * 0.415, 44, 12);
      g.fillRect(pw * 0.26, h * 0.4, 24, 10);
      title('OFF-ROAD', h * 0.8, 34, '#ffe9c2');
      title('READY', h * 0.89, 34, '#f6b24a');
    },
    () => {
      // A road running into the distance.
      g.fillStyle = '#1f5f63';
      g.fillRect(0, 0, pw, h);
      g.fillStyle = '#2f3434';
      g.beginPath();
      g.moveTo(pw * 0.47, h * 0.18);
      g.lineTo(pw * 0.53, h * 0.18);
      g.lineTo(pw * 0.9, h * 0.68);
      g.lineTo(pw * 0.1, h * 0.68);
      g.fill();
      g.fillStyle = '#f3c74a';
      for (let k = 0; k < 6; k += 1) {
        const t0 = k / 6;
        const t1 = t0 + 0.08;
        g.fillRect(pw / 2 - 1 - t0 * 4, h * (0.18 + t0 * 0.5), 2 + t0 * 8, h * (t1 - t0) * 0.5);
      }
      title('BUILT FOR', h * 0.8, 28, '#e9f3ef');
      title('INDIAN ROADS', h * 0.89, 28, '#f3c74a');
    },
    () => {
      // A tyre, drawn large.
      g.fillStyle = '#efe6d3';
      g.fillRect(0, 0, pw, h);
      const cx = pw / 2;
      const cy = h * 0.4;
      g.fillStyle = '#1d1d1d';
      g.beginPath();
      g.arc(cx, cy, 92, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#3a3a3a';
      g.lineWidth = 6;
      for (let k = 0; k < 28; k += 1) {
        const a = (k / 28) * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * 78, cy + Math.sin(a) * 78);
        g.lineTo(cx + Math.cos(a) * 92, cy + Math.sin(a) * 92);
        g.stroke();
      }
      g.fillStyle = '#b8bcbf';
      g.beginPath();
      g.arc(cx, cy, 48, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#6c7174';
      g.beginPath();
      g.arc(cx, cy, 14, 0, Math.PI * 2);
      g.fill();
      title('GENUINE', h * 0.8, 32, '#a3151c');
      title('PARTS', h * 0.89, 32, '#1d1d1d');
    },
    () => {
      // Racing stripes.
      g.fillStyle = '#16233a';
      g.fillRect(0, 0, pw, h);
      [['#d8312b', 0], ['#f3c74a', 34], ['#efe6d3', 68]].forEach(([c, off]) => {
        g.fillStyle = c;
        g.beginPath();
        g.moveTo(-40 + off, h * 0.7);
        g.lineTo(-10 + off, h * 0.7);
        g.lineTo(pw + 20 + off - 60, 0);
        g.lineTo(pw - 10 + off - 60, 0);
        g.fill();
      });
      title('DRIVE', h * 0.8, 36, '#efe6d3');
      title('YOUR WAY', h * 0.89, 30, '#f3c74a');
    },
  ];
  draw.forEach((fn, i) => {
    g.save();
    g.translate(i * pw, 0);
    g.beginPath();
    g.rect(0, 0, pw, h);
    g.clip();
    fn();
    g.restore();
  });
}

/** A plane showing poster `i` of the strip. */
function posterPlane(i, w, h, mat) {
  const geo = new PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  for (let k = 0; k < uv.count; k += 1) uv.setX(k, (i + uv.getX(k)) / POSTERS);
  return new Mesh(geo, mat);
}

/** The shop clock, at ten past ten. */
function clockFace(g, w, h) {
  const c = w / 2;
  g.fillStyle = '#a3151c';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#fbf8f1';
  g.beginPath();
  g.arc(c, c, c * 0.9, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#1d1d1d';
  for (let k = 0; k < 60; k += 1) {
    const a = (k / 60) * Math.PI * 2;
    const long = k % 5 === 0;
    g.lineWidth = long ? 5 : 2;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * c * (long ? 0.7 : 0.78), c + Math.sin(a) * c * (long ? 0.7 : 0.78));
    g.lineTo(c + Math.cos(a) * c * 0.84, c + Math.sin(a) * c * 0.84);
    g.stroke();
  }
  g.lineCap = 'round';
  const hand = (turns, len, width) => {
    const a = turns * Math.PI * 2 - Math.PI / 2;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(c, c);
    g.lineTo(c + Math.cos(a) * len, c + Math.sin(a) * len);
    g.stroke();
  };
  hand(10.17 / 12, c * 0.45, 9);
  hand(10 / 60, c * 0.66, 6);
  g.fillStyle = '#1d1d1d';
  g.textAlign = 'center';
  g.font = `700 ${Math.round(w * 0.07)}px ${SANS}`;
  g.fillText('AUTOBACS', c, c * 1.35);
}

/** No-smoking board, in English and Hindi, as every workshop has. */
function noSmoking(g, w, h) {
  g.fillStyle = '#fbf8f1';
  g.fillRect(0, 0, w, h);
  const c = w / 2;
  const cy = h * 0.36;
  const r = w * 0.32;
  g.fillStyle = '#2a2a2a';
  g.fillRect(c - r * 0.62, cy - 8, r * 1.1, 16);
  g.fillStyle = '#e07b26';
  g.fillRect(c + r * 0.48, cy - 8, r * 0.16, 16);
  g.strokeStyle = '#c4121c';
  g.lineWidth = 18;
  g.beginPath();
  g.arc(c, cy, r, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(c - r * 0.7, cy - r * 0.7);
  g.lineTo(c + r * 0.7, cy + r * 0.7);
  g.stroke();
  g.fillStyle = '#c4121c';
  g.textAlign = 'center';
  g.font = `800 ${Math.round(w * 0.12)}px ${SANS}`;
  g.fillText('NO SMOKING', c, h * 0.8);
  g.font = `700 ${Math.round(w * 0.1)}px sans-serif`;
  g.fillText('धूम्रपान वर्जित', c, h * 0.93);
}

/** Soft warm light spilling onto the floor round the deck: bright at its edge, gone by `pad`. */
function deckSpill(l, w, r, pad) {
  return (g, cw, ch) => {
    const img = g.createImageData(cw, ch);
    const hl = l / 2 - r;
    const hw = w / 2 - r;
    for (let y = 0; y < ch; y += 1) {
      for (let x = 0; x < cw; x += 1) {
        const px = Math.abs(((x + 0.5) / cw - 0.5) * (l + pad * 2)) - hl;
        const pz = Math.abs(((y + 0.5) / ch - 0.5) * (w + pad * 2)) - hw;
        const d = Math.hypot(Math.max(px, 0), Math.max(pz, 0)) - r; // outside the deck's outline
        const a = d < 0 ? 0 : Math.max(0, 1 - d / pad) ** 2.2;
        const o = (y * cw + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = 255;
        img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(a * 255);
      }
    }
    g.putImageData(img, 0, 0);
  };
}

/** A rounded rectangle, centred, l along x and w along y. */
function roundedRect(l, w, r, shape = new Shape()) {
  const x = l / 2;
  const y = w / 2;
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r);
  shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(-x + r, y);
  shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r);
  shape.quadraticCurveTo(-x, -y, -x + r, -y);
  return shape;
}

/** A rounded-rectangle outline shape laid flat: `outer` grown by `band` round it. */
function flatExtrude(shape, depth) {
  const geo = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 });
  geo.rotateX(-Math.PI / 2); // the shape lies on the floor, the depth rises
  return geo;
}

function tyre(r, wdt) {
  const t = new Mesh(new TorusGeometry(r - wdt * 0.45, wdt * 0.5, 10, 28), rubber);
  t.scale.z = 1.4;
  const rim = new Mesh(new CylinderGeometry(r * 0.55, r * 0.55, wdt * 0.8, 20), chrome);
  rim.rotation.x = Math.PI / 2;
  return group(t, rim);
}

/**
 * The garage's reflection map: what the paint, glass, chrome and floor mirror —
 * the same room, simplified: cream walls, red brick, a pale ceiling, the dome
 * lamps as hot dots and the tube lights as bright bars. Rendered once into a
 * blurred map, so it is free per frame and is most of what lights the room.
 */
function garageEnvironment(renderer) {
  const env = new Scene();
  const y0 = -(PLINTH_H + 0.95); // centred on the car's middle, not the floor
  const face = (hex, k) => new MeshBasicMaterial({ color: new Color(hex).multiplyScalar(k), side: BackSide });
  const brick = face('#9a5a44', 0.9);
  const plaster = face('#efe6d6', 0.9);
  // BoxGeometry faces: +x, -x, +y, -y, +z, -z. The dark wooden ceiling gives the
  // paint a deep top half with the lamps as bright points in it, as in a showroom.
  env.add(box(ROOM_X * 2, ROOM_H, ROOM_Z * 2, [brick, plaster, face('#4a3424', 0.5), face('#5a5956', 0.5), plaster, brick], 0, y0 + ROOM_H / 2, 0));
  const hot = new MeshBasicMaterial({ color: new Color(BULB).multiplyScalar(14) });
  LAMP_XS.forEach((x) => LAMP_ZS.forEach((z) => env.add(box(0.3, 0.04, 0.3, hot, x, y0 + LAMP_Y, z))));
  const tube = new MeshBasicMaterial({ color: new Color(TUBE).multiplyScalar(7) });
  for (const s of [-1, 1]) {
    for (const a of [-5.5, -2, 2, 5.5]) {
      env.add(box(1.2, 0.06, 0.06, tube, a, y0 + 4.35, s * (ROOM_Z - 0.15)));
      env.add(box(0.06, 0.06, 1.2, tube, s * (ROOM_X - 0.15), y0 + 4.35, a));
    }
  }
  const pmrem = new PMREMGenerator(renderer);
  const map = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  env.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
  return map;
}

/**
 * Builds the workshop round the car, classic and warm: a dark timber ceiling on
 * beams with brass-rimmed dome lamps. Walls: red brick behind the car (-Z) with
 * the green signboard and posters under brass picture lights; brick on the right
 * (+X) with the clock, a leather Chesterfield on a dhurrie and a vintage petrol
 * pump; lime-washed plaster over walnut wainscot on the left (-X, the rolling
 * shutter with its marigold garland) and in front (+Z, the tool bench and oil shelf).
 * Pieces that share a material are joined (a few dozen draw calls in all) and
 * nothing in the room casts a shadow: only the car does, onto the deck and floor.
 * Returns setLight(bulbs, tubes, deck), each 0–1, for the opening and night mode.
 */
function buildGarage(scene) {
  const room = new Group();
  scene.add(room);
  const add = (...items) => items.forEach((o) => room.add(o));
  const wallAt = (mat, len, pos, ry) => {
    const m = new Mesh(new PlaneGeometry(len, ROOM_H), mat);
    m.position.set(...pos);
    m.rotation.y = ry;
    return m;
  };
  /** Something hung flat on a wall: `side` is '-z', '+x', '-x' or '+z'; `along` runs left to right as you face it. */
  const onWall = (obj, side, along, y, off = 0.02) => {
    const at = {
      '-z': [along, y, -ROOM_Z + off, 0],
      '+z': [-along, y, ROOM_Z - off, Math.PI],
      '-x': [-ROOM_X + off, y, -along, Math.PI / 2],
      '+x': [ROOM_X - off, y, along, -Math.PI / 2],
    }[side];
    obj.position.set(at[0], at[1], at[2]);
    obj.rotation.y = at[3];
    return obj;
  };

  // Walls, floor and ceiling.
  const brickMat = new MeshStandardMaterial({ map: canvasTexture(1024, 1008, brickWall, ROOM_X, ROOM_H / 2), roughness: 0.9, envMapIntensity: 0.7 });
  const plasterMat = new MeshStandardMaterial({ map: canvasTexture(512, 512, plasterWall, ROOM_X / 1.5, ROOM_H / 3), roughness: 0.95, envMapIntensity: 0.8 });
  add(
    wallAt(brickMat, ROOM_X * 2, [0, ROOM_H / 2, -ROOM_Z], 0),
    wallAt(brickMat, ROOM_Z * 2, [ROOM_X, ROOM_H / 2, 0], -Math.PI / 2),
    wallAt(plasterMat, ROOM_Z * 2, [-ROOM_X, ROOM_H / 2, 0], Math.PI / 2),
    wallAt(plasterMat, ROOM_X * 2, [0, ROOM_H / 2, ROOM_Z], Math.PI),
  );
  // Walnut wainscot on the plaster walls, under a moulded cap rail.
  const dado = new MeshStandardMaterial({ map: canvasTexture(512, 512, woodPanel, (ROOM_Z * 2) / 1.2, 1), roughness: 0.45, envMapIntensity: 0.6 });
  const band = new MeshStandardMaterial({ color: '#3a2416', roughness: 0.4 });
  add(box(0.02, 1.1, ROOM_Z * 2, dado, -ROOM_X + 0.01, 0.55, 0), box(ROOM_X * 2, 1.1, 0.02, dado, 0, 0.55, ROOM_Z - 0.01));
  add(box(0.06, 0.07, ROOM_Z * 2, band, -ROOM_X + 0.03, 1.13, 0), box(ROOM_X * 2, 0.07, 0.06, band, 0, 1.13, ROOM_Z - 0.03));
  // A cement skirting along the foot of the brick walls.
  const skirting = new MeshStandardMaterial({ color: '#5b5955', roughness: 0.8 });
  add(box(ROOM_X * 2, 0.14, 0.03, skirting, 0, 0.07, -ROOM_Z + 0.015), box(0.03, 0.14, ROOM_Z * 2, skirting, ROOM_X - 0.015, 0.07, 0));

  const floorMat = new MeshStandardMaterial({ map: canvasTexture(512, 512, tileFloor, (ROOM_X * 2) / 1.2, (ROOM_Z * 2) / 1.2), roughness: 0.2, metalness: 0, envMapIntensity: 0.6 });
  const floor = new Mesh(new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  add(floor);

  // Dark-stained timber ceiling (the deck's planks, darkened) on timber beams.
  const ceiling = new Mesh(
    new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2),
    new MeshStandardMaterial({ map: canvasTexture(1024, 256, teakDeck, (ROOM_X * 2) / 2, (ROOM_Z * 2) / 0.6), color: '#6a5444', roughness: 0.7 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ROOM_H;
  add(ceiling);
  const beamMat = new MeshStandardMaterial({ color: '#2e2017', roughness: 0.6 });
  [-6.3, -3.6, 3.6, 6.3].forEach((x) => add(box(0.2, 0.34, ROOM_Z * 2, beamMat, x, ROOM_H - 0.17, 0)));
  add(box(ROOM_X * 2, 0.22, 0.16, beamMat, 0, ROOM_H - 0.11, -3.2), box(ROOM_X * 2, 0.22, 0.16, beamMat, 0, ROOM_H - 0.11, 3.2));

  // Dome lamps over the deck: dark shade, lit inside, a warm bulb, a cord to the roof.
  const shadeMat = new MeshStandardMaterial({ color: '#25282b', metalness: 0.65, roughness: 0.32 });
  const shadeInMat = new MeshBasicMaterial({ color: BULB, side: BackSide, toneMapped: false });
  const bulbMat = new MeshBasicMaterial({ color: BULB, toneMapped: false });
  const brass = new MeshStandardMaterial({ color: '#c9a25a', metalness: 0.9, roughness: 0.3 });
  const dome = (r) => new SphereGeometry(r, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const rimRing = new TorusGeometry(LAMP_R, 0.012, 6, 28);
  LAMP_XS.forEach((x) => LAMP_ZS.forEach((z) => {
    const shade = new Mesh(dome(LAMP_R), shadeMat);
    shade.position.set(x, LAMP_Y, z);
    const inner = new Mesh(dome(LAMP_R - 0.008), shadeInMat);
    inner.position.set(x, LAMP_Y, z);
    const bulb = new Mesh(new SphereGeometry(0.065, 12, 8), bulbMat);
    bulb.position.set(x, LAMP_Y + 0.03, z);
    const rimMesh = new Mesh(rimRing, brass);
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.set(x, LAMP_Y, z);
    const top = LAMP_Y + LAMP_R;
    add(shade, inner, bulb, rimMesh, box(0.014, ROOM_H - top, 0.014, trim, x, (ROOM_H + top) / 2, z));
  }));

  // Tube lights high on every wall.
  const fitMat = new MeshStandardMaterial({ color: '#e9e9e6', roughness: 0.6 });
  const tubeMat = new MeshBasicMaterial({ color: TUBE, toneMapped: false });
  for (const side of ['-z', '+z', '-x', '+x']) {
    for (const a of [-5.5, -2, 2, 5.5]) {
      add(onWall(box(1.26, 0.05, 0.09, fitMat, 0, 0, 0), side, a, 4.4, 0.06));
      add(onWall(box(1.2, 0.035, 0.035, tubeMat, 0, 0, 0), side, a, 4.35, 0.1));
    }
  }

  // The teak display deck, its edge trim, a warm LED line under the lip and its spill on the floor.
  const deckMats = [
    new MeshStandardMaterial({ map: canvasTexture(1024, 256, teakDeck, 0.5, 1 / 0.6), roughness: 0.5, envMapIntensity: 0.45 }),
    new MeshStandardMaterial({ color: '#2a2622', metalness: 0.5, roughness: 0.4 }),
  ];
  const deck = new Mesh(flatExtrude(roundedRect(DECK_L, DECK_W, DECK_R), PLINTH_H - 0.035), deckMats);
  deck.position.y = 0.035;
  deck.receiveShadow = true;
  const plinthBase = new Mesh(flatExtrude(roundedRect(DECK_L - 0.12, DECK_W - 0.12, DECK_R - 0.06), 0.035), deckMats[1]);
  const ledMat = new MeshBasicMaterial({ color: BULB, toneMapped: false, transparent: true });
  const ledShape = roundedRect(DECK_L - 0.1, DECK_W - 0.1, DECK_R - 0.05);
  ledShape.holes.push(roundedRect(DECK_L - 0.14, DECK_W - 0.14, DECK_R - 0.07));
  const led = new Mesh(flatExtrude(ledShape, 0.012), ledMat);
  led.position.y = 0.012;
  const spillPad = 1.1;
  const glowMat = new MeshBasicMaterial({
    map: canvasTexture(256, 140, deckSpill(DECK_L, DECK_W, DECK_R, spillPad)),
    color: BULB,
    transparent: true,
    opacity: 0.35,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const glow = new Mesh(new PlaneGeometry(DECK_L + spillPad * 2, DECK_W + spillPad * 2), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.004;
  add(deck, plinthBase, led, glow);

  // Back wall (-Z): the signboard with two gooseneck lamps, framed posters, a wheel rack.
  const signTex = canvasTexture(1024, 256, signboard);
  const signMat = new MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: '#ffffff', emissiveIntensity: 0.22, roughness: 0.55 });
  const steelFrame = new MeshStandardMaterial({ color: '#2b2e31', metalness: 0.6, roughness: 0.4 });
  add(onWall(box(6.4, 1.75, 0.08, steelFrame, 0, 0, 0), '-z', -3.3, 3.0, 0.04));
  add(onWall(new Mesh(new PlaneGeometry(6.2, 1.55), signMat), '-z', -3.3, 3.0, 0.085));
  [-5.4, -3.3, -1.2].forEach((a) => {
    add(onWall(box(0.04, 0.04, 0.55, steelFrame, 0, 0, 0), '-z', a, 4.15, 0.27));
    const head = onWall(box(0.24, 0.08, 0.14, steelFrame, 0, 0, 0), '-z', a, 4.1, 0.55);
    head.rotation.x = 0.5;
    add(head, onWall(box(0.2, 0.012, 0.09, bulbMat, 0, 0, 0), '-z', a, 4.06, 0.55));
  });

  const posterMat = new MeshStandardMaterial({ map: canvasTexture(1024, 384, posters), roughness: 0.6 });
  const frameMat = new MeshStandardMaterial({ color: '#3a2618', roughness: 0.5 });
  const poster = (i, side, along) => {
    add(onWall(box(1.38, 2.02, 0.05, frameMat, 0, 0, 0), side, along, 2.3, 0.03));
    add(onWall(posterPlane(i, 1.24, 1.86, posterMat), side, along, 2.3, 0.06));
    // A brass picture light over it.
    add(onWall(box(0.7, 0.06, 0.08, brass, 0, 0, 0), side, along, 3.42, 0.2));
    add(onWall(box(0.04, 0.04, 0.18, brass, 0, 0, 0), side, along, 3.42, 0.09));
    add(onWall(box(0.64, 0.01, 0.05, bulbMat, 0, 0, 0), side, along, 3.385, 0.2));
  };
  poster(0, '-z', 1.0);
  poster(1, '-z', 2.75);

  const rackMat = new MeshStandardMaterial({ color: '#30343a', metalness: 0.6, roughness: 0.4 });
  [1.0, 2.05].forEach((y) => add(onWall(box(2.6, 0.05, 0.32, rackMat, 0, 0, 0), '-z', 5.8, y, 0.2)));
  [[5.0, 1.45], [5.8, 1.45], [6.6, 1.45], [5.0, 2.5], [5.8, 2.5], [6.6, 2.5]].forEach(([a, y]) => {
    add(onWall(tyre(0.4, 0.26), '-z', a, y, 0.26));
  });

  // Right wall (+X): the clock, two posters, a customer lounge (leather sofa on a
  // dhurrie, a side table) and a vintage petrol pump.
  const clock = onWall(new Mesh(new CircleGeometry(0.32, 40), new MeshStandardMaterial({ map: canvasTexture(256, 256, clockFace), roughness: 0.4 })), '+x', 0, 3.4, 0.04);
  add(clock, onWall(box(0.7, 0.7, 0.03, frameMat, 0, 0, 0), '+x', 0, 3.4, 0.02));
  poster(2, '+x', -2.2);
  poster(3, '+x', 2.2);
  const red = new MeshStandardMaterial({ color: '#b3231f', metalness: 0.45, roughness: 0.35 });
  const leather = new MeshStandardMaterial({ color: '#5b2c17', roughness: 0.42, envMapIntensity: 0.8 });
  const darkWood = new MeshStandardMaterial({ color: '#2a1a10', roughness: 0.45 });
  const sx = ROOM_X - 0.5; // the sofa's middle, front to back
  add(box(0.9, 0.3, 2.5, leather, sx, 0.3, 0)); // base
  add(box(0.72, 0.14, 2.2, leather, sx - 0.06, 0.52, 0)); // seat cushion
  add(box(0.24, 0.55, 2.5, leather, sx + 0.33, 0.72, 0)); // back
  [-1, 1].forEach((s) => {
    const arm = new Mesh(new CylinderGeometry(0.15, 0.15, 0.9, 16), leather);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(sx, 0.62, s * 1.18);
    add(arm, box(0.9, 0.3, 0.3, leather, sx, 0.45, s * 1.18));
    [-0.35, 0.35].forEach((dx) => add(box(0.06, 0.15, 0.06, darkWood, sx + dx, 0.075, s * 1.15)));
  });
  // Buttons tufted into the back, Chesterfield style.
  for (let k = 0; k < 9; k += 1) {
    for (let r = 0; r < 2; r += 1) add(box(0.02, 0.025, 0.025, darkWood, sx + 0.21, 0.72 + r * 0.16, -1.0 + k * 0.25 + (r ? 0.125 : 0)));
  }
  const rug = new Mesh(new PlaneGeometry(1.9, 3.0), new MeshStandardMaterial({ map: canvasTexture(256, 384, dhurrie), roughness: 0.95 }));
  rug.rotation.x = -Math.PI / 2;
  rug.rotation.z = Math.PI / 2;
  rug.position.set(ROOM_X - 1.55, 0.003, 0);
  add(rug);
  const tableTop = new Mesh(new CylinderGeometry(0.35, 0.35, 0.04, 24), darkWood);
  tableTop.position.set(ROOM_X - 1.6, 0.48, 0);
  const tableLeg = new Mesh(new CylinderGeometry(0.04, 0.12, 0.46, 12), brass);
  tableLeg.position.set(ROOM_X - 1.6, 0.23, 0);
  add(tableTop, tableLeg);

  // The vintage pump: red body, cream dial, a lit glass globe, a hose to its nozzle.
  const pz = 5.4;
  const px = ROOM_X - 0.45;
  add(box(0.5, 1.45, 0.5, red, px, 0.78, pz), box(0.62, 0.06, 0.62, darkWood, px, 0.03, pz));
  const dial = new Mesh(new PlaneGeometry(0.4, 0.55), new MeshStandardMaterial({ map: canvasTexture(128, 176, pumpFace), roughness: 0.4 }));
  dial.rotation.y = -Math.PI / 2;
  dial.position.set(px - 0.255, 1.12, pz);
  add(dial);
  const cap = new Mesh(new CylinderGeometry(0.2, 0.25, 0.12, 20), chrome);
  cap.position.set(px, 1.57, pz);
  const globe = new Mesh(new SphereGeometry(0.2, 18, 12), bulbMat);
  globe.position.set(px, 1.8, pz);
  add(cap, globe);
  const hose = new Mesh(new TubeGeometry(new CatmullRomCurve3([
    new Vector3(px - 0.25, 1.0, pz + 0.2),
    new Vector3(px - 0.4, 0.5, pz + 0.3),
    new Vector3(px - 0.3, 0.15, pz + 0.35),
    new Vector3(px - 0.27, 0.9, pz + 0.27),
  ]), 24, 0.022, 6), rubber);
  add(hose, box(0.06, 0.14, 0.06, chrome, px - 0.27, 0.95, pz + 0.27));

  // Left wall (-X): the rolling shutter, a marigold garland and mango-leaf toran over it,
  // hazard stripes at its foot, a no-smoking board and an extinguisher.
  const shutterMat = new MeshStandardMaterial({ map: canvasTexture(256, 512, rollingShutter), metalness: 0.55, roughness: 0.45 });
  const shutterSteel = new MeshStandardMaterial({ color: '#7d8285', metalness: 0.6, roughness: 0.4 });
  const SHUT_AT = 2.6; // along the wall as you face it: towards the back wall
  const shutZ = -SHUT_AT;
  const SHUT_W = 4.2;
  const SHUT_H = 3.5;
  add(onWall(new Mesh(new PlaneGeometry(SHUT_W, SHUT_H), shutterMat), '-x', SHUT_AT, SHUT_H / 2, 0.06));
  add(onWall(box(SHUT_W + 0.4, 0.5, 0.42, shutterSteel, 0, 0, 0), '-x', SHUT_AT, SHUT_H + 0.25, 0.21));
  [-1, 1].forEach((s) => add(onWall(box(0.1, SHUT_H, 0.12, shutterSteel, 0, 0, 0), '-x', SHUT_AT + s * (SHUT_W / 2 + 0.05), SHUT_H / 2, 0.06)));
  const hazardMat = new MeshStandardMaterial({ map: canvasTexture(512, 32, hazard), roughness: 0.6 });
  const stripe = new Mesh(new PlaneGeometry(SHUT_W, 0.22), hazardMat);
  stripe.rotation.x = -Math.PI / 2;
  stripe.rotation.z = Math.PI / 2;
  stripe.position.set(-ROOM_X + 0.45, 0.003, shutZ);
  add(stripe);

  const orange = new MeshStandardMaterial({ color: '#ef7d12', roughness: 0.7 });
  const yellow = new MeshStandardMaterial({ color: '#f6b40e', roughness: 0.7 });
  const leaf = new MeshStandardMaterial({ color: '#3f7a2a', roughness: 0.6, side: DoubleSide });
  const bead = new SphereGeometry(0.045, 7, 5);
  const gx = -ROOM_X + 0.5; // just in front of the shutter box
  const gTop = SHUT_H + 0.02;
  const span = SHUT_W + 0.3;
  const sag = (u) => gTop - 0.32 * Math.sin(Math.PI * u);
  let n = 0;
  for (let u = 0; u <= 1.0001; u += 1 / 70) {
    const m = new Mesh(bead, n % 2 ? yellow : orange);
    m.position.set(gx, sag(u), shutZ - span / 2 + u * span);
    add(m);
    n += 1;
  }
  // Hanging strands, and the mango-leaf toran along the top.
  [0, 0.25, 0.5, 0.75, 1].forEach((u, si) => {
    for (let k = 1; k <= 7; k += 1) {
      const m = new Mesh(bead, (k + si) % 2 ? yellow : orange);
      m.position.set(gx, sag(u) - k * 0.075, shutZ - span / 2 + u * span);
      add(m);
    }
  });
  for (let u = 0.04; u < 1; u += 1 / 18) {
    const l = new Mesh(new PlaneGeometry(0.07, 0.2), leaf);
    l.position.set(gx + 0.02, gTop + 0.08, shutZ - span / 2 + u * span);
    l.rotation.y = Math.PI / 2;
    add(l);
  }

  add(onWall(new Mesh(new PlaneGeometry(0.5, 0.62), new MeshStandardMaterial({ map: canvasTexture(256, 320, noSmoking), roughness: 0.6 })), '-x', 0.9, 2.0, 0.03));
  const ext = new Mesh(new CylinderGeometry(0.1, 0.1, 0.55, 16), red);
  ext.position.set(-ROOM_X + 0.18, 0.95, -0.4);
  add(ext, box(0.06, 0.08, 0.06, trim, -ROOM_X + 0.18, 1.27, -0.4));

  // Front wall (+Z): tool bench with a pegboard, an oil shelf, a stack of tyres in the corner.
  const benchTop = new MeshStandardMaterial({ color: '#7a5434', roughness: 0.6 });
  const benchSteel = new MeshStandardMaterial({ color: '#3a4a5a', metalness: 0.45, roughness: 0.45 });
  const bx = -2.8; // along the wall as you face it
  add(onWall(box(3.4, 0.07, 0.75, benchTop, 0, 0, 0), '+z', bx, 0.95, 0.4));
  [-1.6, 1.6].forEach((o) => add(onWall(box(0.06, 0.92, 0.7, benchSteel, 0, 0, 0), '+z', bx + o, 0.46, 0.4)));
  add(onWall(box(1.0, 0.8, 0.62, red, 0, 0, 0), '+z', bx - 1.0, 0.42, 0.38));
  for (let k = 0; k < 4; k += 1) add(onWall(box(0.8, 0.02, 0.02, chrome, 0, 0, 0), '+z', bx - 1.0, 0.18 + k * 0.18, 0.7));
  const peg = new MeshStandardMaterial({ color: '#c8b089', roughness: 0.8 });
  add(onWall(box(3.4, 1.2, 0.03, peg, 0, 0, 0), '+z', bx, 1.95, 0.02));
  const toolMat = new MeshStandardMaterial({ color: '#b5babd', metalness: 0.9, roughness: 0.25 });
  for (let k = 0; k < 16; k += 1) {
    const len = 0.16 + (k % 4) * 0.06;
    const t = onWall(box(0.035, len, 0.02, k % 5 === 0 ? red : toolMat, 0, 0, 0), '+z', bx - 1.5 + k * 0.2, 2.05 - (k % 2) * 0.4, 0.05);
    t.rotation.z = (k % 3) * 0.15 - 0.15;
    add(t);
  }

  const shelfX = 3.2;
  [0.1, 0.7, 1.3, 1.9].forEach((y) => add(onWall(box(1.8, 0.04, 0.45, benchSteel, 0, 0, 0), '+z', shelfX, y, 0.25)));
  [-0.88, 0.88].forEach((o) => add(onWall(box(0.04, 2.1, 0.45, benchSteel, 0, 0, 0), '+z', shelfX + o, 1.05, 0.25)));
  const cans = [orange, red, new MeshStandardMaterial({ color: '#1f4f9a', metalness: 0.3, roughness: 0.4 }), yellow];
  const card = new MeshStandardMaterial({ color: '#b08a5a', roughness: 0.85 });
  const can = new CylinderGeometry(0.08, 0.08, 0.26, 12);
  [0.12, 0.72, 1.32].forEach((y, row) => {
    for (let k = 0; k < 7; k += 1) {
      if ((k + row) % 4 === 3) {
        add(onWall(box(0.3, 0.24, 0.32, card, 0, 0, 0), '+z', shelfX - 0.75 + k * 0.24, y + 0.14, 0.25));
        continue;
      }
      add(onWall(new Mesh(can, cans[(k + row) % cans.length]), '+z', shelfX - 0.75 + k * 0.24, y + 0.15, 0.25));
    }
  });

  for (let k = 0; k < 4; k += 1) {
    const t = tyre(0.38, 0.24);
    t.rotation.x = Math.PI / 2;
    t.position.set(-ROOM_X + 1.0, 0.12 + k * 0.25, ROOM_Z - 1.0);
    add(t);
  }

  // Floor-standing kit: an air compressor by the wheel rack, a tool trolley by the bench.
  const tank = new Mesh(new CylinderGeometry(0.26, 0.26, 1.0, 18), red);
  tank.rotation.x = Math.PI / 2;
  tank.position.set(ROOM_X - 0.7, 0.36, -5.6);
  add(tank, box(0.34, 0.26, 0.4, benchSteel, ROOM_X - 0.7, 0.74, -5.75), box(0.1, 0.1, 0.04, chrome, ROOM_X - 0.7, 0.68, -5.08));
  [[-0.35, -1], [0.35, -1], [-0.35, 1], [0.35, 1]].forEach(([dz, s]) => add(box(0.06, 0.12, 0.06, trim, ROOM_X - 0.7 + s * 0.16, 0.06, -5.6 + dz)));
  add(box(0.75, 0.9, 0.48, red, 0.6, 0.55, ROOM_Z - 0.8));
  for (let k = 0; k < 4; k += 1) add(box(0.6, 0.02, 0.02, chrome, 0.6, 0.3 + k * 0.18, ROOM_Z - 1.05));
  add(box(0.7, 0.03, 0.03, chrome, 0.6, 1.08, ROOM_Z - 1.07));
  [[-0.3, -0.18], [0.3, -0.18], [-0.3, 0.18], [0.3, 0.18]].forEach(([dx, dz]) => {
    const w = new Mesh(new CylinderGeometry(0.05, 0.05, 0.04, 12), rubber);
    w.rotation.x = Math.PI / 2;
    w.position.set(0.6 + dx, 0.05, ROOM_Z - 0.8 + dz);
    add(w);
  });

  // Join the room's pieces by material: a few dozen draw calls instead of hundreds.
  room.updateMatrixWorld(true);
  mergeByMaterial(room, room, new Set([floor, deck, led, glow]));
  // Only the car casts a shadow; only the floor and deck receive one.
  room.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    o.receiveShadow = o === floor || o === deck;
  });

  const bulbColour = new Color(BULB);
  const tubeColour = new Color(TUBE);
  return {
    /** Each 0–1: the dome lamps, the tube lights, the deck's LED line and its spill. */
    setLight(bulbs, tubes, deckLed) {
      bulbMat.color.copy(bulbColour).multiplyScalar(bulbs);
      shadeInMat.color.copy(bulbColour).multiplyScalar(0.15 + 0.85 * bulbs);
      tubeMat.color.copy(tubeColour).multiplyScalar(tubes);
      ledMat.opacity = deckLed;
      glowMat.opacity = 0.35 * deckLed;
      signMat.emissiveIntensity = 0.22 * Math.max(bulbs, 0.3);
    },
  };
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
  // Khronos PBR Neutral: made for product shots — the paint shows its true colour
  // (ACES shifted the red towards salmon pink under bright light).
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  // Nothing that casts a shadow moves when the camera turns, so the shadow map is
  // redrawn only when the car or its parts change (shadowsStale), not every frame.
  renderer.shadowMap.autoUpdate = false;
  let shadowsStale = true;

  const scene = new Scene();
  scene.background = new Color('#d9d2c6');

  const camera = new PerspectiveCamera(40, 1, 0.1, 80);
  camera.position.copy(focusPosition(FOCUS.paint));

  // The garage's reflection map is what the paint, glass and chrome mirror, and
  // most of what lights the room.
  const ENV_LEVEL = 1.0;
  scene.environment = garageEnvironment(renderer);
  scene.environmentIntensity = ENV_LEVEL;
  const HEMI_LEVEL = 0.9;
  const hemi = new HemisphereLight('#fff3e0', '#6e5d4c', HEMI_LEVEL);
  scene.add(hemi);
  // The dome lamps as light: one shadow-casting key straight down on the car, a
  // low fill from the front and a warm rim from behind. Four lights in all.
  const KEY_LEVEL = 2.0;
  const key = new DirectionalLight('#fff2dc', KEY_LEVEL);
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
  const FILL_LEVEL = 0.6;
  const fill = new DirectionalLight('#ffffff', FILL_LEVEL);
  fill.position.set(6, 2.2, 3);
  const RIM_LEVEL = 0.5;
  const rim = new DirectionalLight('#ffe6c4', RIM_LEVEL);
  rim.position.set(-6, 3, -6);
  scene.add(fill, rim);
  const studio = buildGarage(scene);

  /**
   * The opening: the garage powers up — the dome lamps flicker on, the room
   * fills with light, the deck's LED line glows — while the camera sweeps in from a
   * low angle to the opening view. Off when the phone asks for reduced motion.
   */
  const INTRO_S = 3.2;
  let intro = cfg.still ? null : { t: 0, camera: true };
  const introFrom = focusPosition([1.95, 1.42, 1.18]);
  const introTo = focusPosition(FOCUS.paint);
  if (intro) camera.position.copy(introFrom);
  // Flicker: the lamps' on/off steps as the starter catches.
  const FLICKER = [[0.06, 0.1], [0.15, 0.2], [0.23, 1]];
  const ease = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Night mode (0 = garage lights, 1 = lights down, the car's own lamps on), eased.
  let night = 0;
  let nightTarget = 0;
  /** Room light for opening time t (0–1; 1 once open) and the night level. */
  function lightLevels(t) {
    const bulbs = FLICKER.some(([a, b]) => t >= a && t < b) ? 1 : 0.04;
    const room = (0.12 + 0.88 * ease(0.22, 0.6, t)) * (1 - 0.82 * night);
    studio.setLight(bulbs * (1 - 0.8 * night), ease(0.3, 0.55, t) * (1 - 0.85 * night), ease(0.45, 0.7, t));
    scene.environmentIntensity = ENV_LEVEL * Math.max(0.06, room * (bulbs > 0.5 ? 1 : 0.4));
    hemi.intensity = HEMI_LEVEL * room;
    key.intensity = KEY_LEVEL * room * (bulbs > 0.5 ? 1 : 0.3);
    fill.intensity = FILL_LEVEL * room;
    rim.intensity = RIM_LEVEL * room * (1 + night); // keep the car's outline at night
  }
  if (intro) lightLevels(0);

  // A soft dark patch under the car, so it sits on the floor rather than floating.
  const contact = new Mesh(
    new PlaneGeometry(5.9, 2.6), // inside the deck's edge, so the teak still reads as teak
    new MeshBasicMaterial({
      map: canvasTexture(256, 128, (g, w, h) => {
        const grad = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
        // Dark right under the car: the car hides the ceiling light from the floor there.
        grad.addColorStop(0, 'rgba(0,0,0,0.85)');
        grad.addColorStop(0.55, 'rgba(0,0,0,0.6)');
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
  contact.position.y = PLINTH_H + 0.004;
  // After the deck's floor glow, whatever the camera angle.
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
  // Highest the camera may go: just under the roof beams and tube lights.
  controls.minPolarAngle = Math.acos((ROOM_H - 0.8 - TARGET_Y) / controls.maxDistance);
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  // Slow display spin — after the opening sweep, until the customer takes over.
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
