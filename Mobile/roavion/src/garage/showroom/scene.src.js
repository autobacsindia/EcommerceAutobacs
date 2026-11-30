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
 *   window.showroom.setLooks({ bumper: { version, finish } }) – each part's version
 *   window.showroom.setWheels({ design, finish, size, tyre }) – the wheel look
 *                                                       (design 'stock' = the car's own)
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
  LatheGeometry,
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
// The real AUTOBACS logo, inlined as a data URL by the build (no file is fetched).
import LOGO_URL from '../../../assets/autobacs-logo.png';
import { ease, roomLight } from './roomLight.js';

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

// ── wheels and tyres the customer picks ─────────────────────────────────────
// Drawn in code, so every version fits every car: the outer tyre size is the
// car's own (wheel pivots carry it), and the rim size sets how tall the sidewall
// is. Wheel space: the axle along +Z, the outer face towards +Z, centre at 0.
// Versions match src/garage/wheels.ts (a test checks every key is here).

const WHEEL_DESIGNS = ['six-spoke', 'five-spoke', 'beadlock', 'mesh'];
const WHEEL_SIZES = [17, 18, 20];
const TYRE_TYPES = ['road', 'all-terrain', 'mud'];
const WHEEL_FINISHES = {
  black: { color: '#0e0f10', metalness: 0.15, roughness: 0.62 },
  gunmetal: { color: '#33373c', metalness: 0.75, roughness: 0.36 },
  silver: { color: '#c3c7cb', metalness: 0.92, roughness: 0.2 },
  bronze: { color: '#8c6a3c', metalness: 0.85, roughness: 0.3 },
};
/** A rim's visible lip stands a little proud of its nominal (bead seat) size. */
const RIM_LIP = 0.018;

const tyreRubber = new MeshStandardMaterial({ color: '#1a1a1b', metalness: 0, roughness: 0.88 });
// Double-sided: the lathed rim pieces are seen from both sides through the spokes.
const rimInside = new MeshStandardMaterial({ color: '#3a3d40', metalness: 0.7, roughness: 0.45, side: DoubleSide });
const caliperRed = new MeshStandardMaterial({ color: '#b0141b', metalness: 0.3, roughness: 0.4 });
const finishMats = {};
function finishMaterial(key) {
  if (!finishMats[key]) finishMats[key] = new MeshStandardMaterial({ ...(WHEEL_FINISHES[key] || WHEEL_FINISHES.black), side: DoubleSide });
  return finishMats[key];
}

/** Part looks from the app: plain slot keys to { version, finish } of plain words only. */
function cleanLooks(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  const word = /^[a-z0-9-]{1,40}$/;
  Object.entries(v).forEach(([k, look]) => {
    if (!word.test(k) || !look || typeof look !== 'object') return;
    out[k] = { version: word.test(look.version) ? look.version : '', finish: word.test(look.finish) ? look.finish : '' };
  });
  return out;
}

/** A wheel setup from the app, each field checked on its own (unknown → the default). */
function cleanWheelSetup(v) {
  const w = v && typeof v === 'object' ? v : {};
  return {
    design: WHEEL_DESIGNS.includes(w.design) ? w.design : 'stock',
    finish: WHEEL_FINISHES[w.finish] ? w.finish : 'black',
    size: WHEEL_SIZES.includes(w.size) ? w.size : 17,
    tyre: TYRE_TYPES.includes(w.tyre) ? w.tyre : 'all-terrain',
  };
}

/** A solid of revolution round the axle (+Z) from [radius, z] pairs. */
function lathe(points, segments) {
  const geo = new LatheGeometry(points.map(([r, z]) => new Vector2(r, z)), segments);
  // Lathe spins round Y; the axle is Z.
  geo.rotateX(Math.PI / 2);
  return geo;
}

/** A box placed round the axle: `a` angle, `r` radius, `z` across; dims radial × along × across; `tilt` turns it on the tread. */
function ringBox(a, r, z, dr, dc, dz, tilt = 0) {
  const g = new BoxGeometry(dr, dc, dz);
  const m = new Matrix4().makeRotationZ(a);
  if (tilt) m.multiply(new Matrix4().makeRotationX(tilt));
  m.setPosition(Math.cos(a) * r, Math.sin(a) * r, z);
  g.applyMatrix4(m);
  return g;
}

/** The tyre: a lathed carcass (bulging sidewalls) plus, off-road, tread blocks. */
function tyreGeometry(type, R, rimR, w) {
  const hw = w / 2;
  const blocks = type === 'mud' ? 0.024 : type === 'all-terrain' ? 0.013 : 0;
  const crown = R - blocks;
  const side = (rimR + crown) / 2;
  const groove = type === 'road' ? 0.007 : 0;
  const carcass = lathe([
    [rimR - 0.004, -hw * 0.84], [rimR + 0.012, -hw * 0.97], [side, -hw - 0.012], [crown - 0.035, -hw * 0.98],
    [crown - 0.01, -hw * 0.86], [crown, -hw * 0.62], [crown, -hw * 0.3], [crown - groove, -hw * 0.27],
    [crown - groove, -hw * 0.19], [crown, -hw * 0.16], [crown, hw * 0.16], [crown - groove, hw * 0.19],
    [crown - groove, hw * 0.27], [crown, hw * 0.3], [crown, hw * 0.62], [crown - 0.01, hw * 0.86],
    [crown - 0.035, hw * 0.98], [side, hw + 0.012], [rimR + 0.012, hw * 0.97], [rimR - 0.004, hw * 0.84],
  ], 56);
  if (!blocks) return carcass;
  const parts = [carcass.toNonIndexed()];
  const push = (g) => parts.push(g.toNonIndexed());
  if (type === 'all-terrain') {
    // Two staggered rows of small chevron blocks, and shoulder blocks.
    const n = 42;
    for (let i = 0; i < n; i += 1) {
      const a = (i * 2 * Math.PI) / n;
      const b = a + Math.PI / n;
      push(ringBox(a, crown + blocks / 2, -hw * 0.36, blocks, 0.048, hw * 0.6, 0.28));
      push(ringBox(b, crown + blocks / 2, hw * 0.36, blocks, 0.048, hw * 0.6, -0.28));
      push(ringBox(a, crown - 0.008, -hw * 0.9, 0.03, 0.04, hw * 0.22));
      push(ringBox(b, crown - 0.008, hw * 0.9, 0.03, 0.04, hw * 0.22));
    }
  } else {
    // Big lugs, wide gaps, and shoulder lugs that wrap down the sidewall.
    const n = 24;
    for (let i = 0; i < n; i += 1) {
      const a = (i * 2 * Math.PI) / n;
      const b = a + Math.PI / n;
      push(ringBox(a, crown + blocks / 2, -hw * 0.34, blocks, 0.085, hw * 0.8, 0.32));
      push(ringBox(b, crown + blocks / 2, hw * 0.34, blocks, 0.085, hw * 0.8, -0.32));
      push(ringBox(a, crown - 0.022, -hw - 0.004, 0.065, 0.07, 0.02));
      push(ringBox(b, crown - 0.022, hw + 0.004, 0.065, 0.07, 0.02));
    }
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

/** One spoke: a flat taper from the hub (r0, half-width h0) to the lip (r1, h1), `depth` thick. */
function spoke(r0, r1, h0, h1, depth, angle, z) {
  const shape = new Shape();
  shape.moveTo(r0, -h0);
  shape.lineTo(r1, -h1);
  shape.lineTo(r1, h1);
  shape.lineTo(r0, h0);
  shape.closePath();
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 });
  g.translate(0, 0, z - depth);
  g.rotateZ(angle);
  return g.toNonIndexed();
}

/** Pieces of the rim, by material: the finish, the chrome bolts, the dark barrel. */
function rimGeometry(design, rimR, w) {
  const hw = w / 2;
  const face = [];
  const bolts = [];
  const lipR = rimR + RIM_LIP;
  const plain = (g) => g.toNonIndexed();
  // How deep the spokes sit behind the lip: a beadlock is deep-dished.
  const faceZ = design === 'beadlock' ? hw * 0.32 : design === 'six-spoke' ? hw * 0.5 : hw * 0.66;
  // The lip: a rounded ring at the outer face.
  face.push(plain(lathe([[rimR - 0.012, hw * 0.72], [lipR - 0.004, hw * 0.74], [lipR, hw * 0.8], [lipR - 0.006, hw * 0.86], [rimR - 0.01, hw * 0.84]], 56)));
  // The dish from the lip down to the spokes.
  face.push(plain(lathe([[rimR - 0.006, hw * 0.74], [rimR - 0.012, faceZ]], 56)));
  const r0 = rimR * 0.26;
  const r1 = rimR - 0.008;
  const spokes = {
    'six-spoke': { n: 6, h0: 0.026, h1: 0.042, d: 0.034 },
    'five-spoke': { n: 5, h0: 0.03, h1: 0.058, d: 0.03 },
    beadlock: { n: 8, h0: 0.016, h1: 0.026, d: 0.028 },
    mesh: { n: 10, h0: 0.012, h1: 0.02, d: 0.026 },
  }[design];
  for (let i = 0; i < spokes.n; i += 1) {
    const a = (i * 2 * Math.PI) / spokes.n + Math.PI / 2;
    face.push(spoke(r0, r1, spokes.h0, spokes.h1, spokes.d, a, faceZ + spokes.d * 0.5));
    // Mesh wheels: a second, thinner spoke between each pair.
    if (design === 'mesh') face.push(spoke(r0 + 0.02, r1, spokes.h0 * 0.7, spokes.h1 * 0.7, spokes.d * 0.8, a + Math.PI / spokes.n, faceZ + spokes.d * 0.3));
  }
  // The hub and centre cap.
  face.push(plain(lathe([[0.001, faceZ + 0.03], [r0 * 0.55, faceZ + 0.028], [r0 * 0.9, faceZ + 0.016], [r0 + 0.006, faceZ - 0.01]], 32)));
  // Lug nuts on a circle round the cap.
  const lugs = design === 'five-spoke' || design === 'mesh' ? 5 : 6;
  for (let i = 0; i < lugs; i += 1) {
    const a = (i * 2 * Math.PI) / lugs;
    const nut = new CylinderGeometry(0.0105, 0.0105, 0.02, 6);
    nut.rotateX(Math.PI / 2);
    nut.translate(Math.cos(a) * r0 * 0.72, Math.sin(a) * r0 * 0.72, faceZ + 0.018);
    bolts.push(plain(nut));
  }
  if (design === 'beadlock') {
    // The beadlock ring clamped over the lip, held by a ring of bolts.
    face.push(plain(lathe([[rimR - 0.03, hw * 0.88], [lipR + 0.008, hw * 0.88], [lipR + 0.008, hw * 0.98], [rimR - 0.03, hw * 0.98], [rimR - 0.03, hw * 0.88]], 56)));
    const n = 24;
    for (let i = 0; i < n; i += 1) {
      const a = (i * 2 * Math.PI) / n;
      const bolt = new CylinderGeometry(0.0075, 0.0075, 0.014, 6);
      bolt.rotateX(Math.PI / 2);
      bolt.translate(Math.cos(a) * (rimR - 0.01), Math.sin(a) * (rimR - 0.01), hw * 0.99);
      bolts.push(plain(bolt));
    }
  }
  // The barrel (inside of the rim) and the brake disc behind the spokes.
  const inside = [plain(new CylinderGeometry(rimR - 0.01, rimR - 0.01, w * 0.84, 40, 1, true).rotateX(Math.PI / 2))];
  const disc = new CylinderGeometry(rimR * 0.78, rimR * 0.78, 0.026, 40);
  disc.rotateX(Math.PI / 2);
  disc.translate(0, 0, faceZ - 0.06);
  inside.push(plain(disc));
  return { face: mergeGeometries(face), bolts: mergeGeometries(bolts), inside: mergeGeometries(inside), caliperZ: faceZ - 0.06 };
}

/**
 * One wheel as the customer set it up, for a tyre of radius R and width w.
 * Five meshes (one per material), shared by all four wheels through clone().
 */
function customWheel(setup, R, w) {
  const tyreW = Math.max(0.2, Math.min(0.34, w || 0.27));
  const rimR = Math.min(R - 0.07, (setup.size * 0.0254) / 2);
  const rim = rimGeometry(setup.design, rimR, tyreW);
  const mesh = (geo, mat) => {
    const m = new Mesh(geo, mat);
    m.castShadow = true;
    return m;
  };
  const caliper = new BoxGeometry(0.05, rimR * 0.5, 0.05);
  caliper.translate(rimR * 0.62, 0, rim.caliperZ);
  caliper.rotateZ(Math.PI * 0.2);
  const g = group(
    mesh(tyreGeometry(setup.tyre, R, rimR, tyreW), tyreRubber),
    mesh(rim.face, finishMaterial(setup.finish)),
    mesh(rim.bolts, chrome),
    mesh(rim.inside, rimInside),
    mesh(caliper, caliperRed),
  );
  g.name = 'custom-wheel';
  return g;
}

function disposeWheel(node) {
  node.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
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
    // Tyre width, for drawing the customer's wheels in the same space.
    pivot.userData.w = boxOf(meshes).getSize(new Vector3()).z;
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
      if (!o.isMesh) return;
      o.castShadow = true;
      // Lamps and lenses keep their own look; the rest is the part's metal (the finish recolours it).
      const m = o.material;
      if (m && !Array.isArray(m) && !m.transparent && !(m.emissive && m.emissive.getHex() > 0)) m.userData.partMetal = true;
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
/** The stainless finish: polished steel in place of black powder coat. */
const polished = new MeshStandardMaterial({ color: '#cdd1d4', metalness: 0.95, roughness: 0.18 });
const shackleRed = new MeshStandardMaterial({ color: '#b3121b', metalness: 0.4, roughness: 0.4 });
const ropeRed = new MeshStandardMaterial({ color: '#c2261d', metalness: 0, roughness: 0.75 });

const side = (fn) => group(fn(1), fn(-1));

/** The rear step bumper every front-bumper version comes with. */
function rearStep(f) {
  const w = f.halfW + 0.03;
  return group(
    box(0.2, 0.2, w * 2, powder, f.rear - 0.08, f.rearBumperY - 0.08, 0),
    box(0.18, 0.025, 0.9, ribbed, f.rear - 0.12, f.rearBumperY + 0.03, 0),
  );
}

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
      rearStep(f),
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

// ── part versions ───────────────────────────────────────────────────────────
// Every part comes in versions (shapes) and finishes; keys match the slots'
// `versions` and `finishes` in src/garage/slots.ts (a test checks both ways).
// The first version of each slot is the one PART_BUILDERS / PART_MODELS draw.

/** Hoop, cross tube and two lamps in front of the grille; the car's own bumper stays. */
function nudgeBar(f) {
  const x = f.front + 0.08;
  const y = f.bumperY;
  const mount = (s) => box(0.05, 0.05, 0.05, powder, x + 0.01, y + 0.34, s * 0.3);
  return group(
    bentTube([[x - 0.12, y - 0.08, 0.46], [x, y + 0.06, 0.46], [x + 0.01, y + 0.3, 0.4], [x + 0.01, y + 0.3, -0.4], [x, y + 0.06, -0.46], [x - 0.12, y - 0.08, -0.46]], 0.032, powder),
    tube([x + 0.005, y + 0.13, 0.45], [x + 0.005, y + 0.13, -0.45], 0.022, powder),
    mount(1),
    mount(-1),
    roundLamp(x + 0.05, y + 0.4, 0.3, 0.062),
    roundLamp(x + 0.05, y + 0.4, -0.3, 0.062),
    rearStep(f),
  );
}

/** A short steel bumper with a winch plate, recovery shackles and two corner lamps. */
function winchBumper(f) {
  const x = f.front + 0.05;
  const w = f.halfW - 0.06;
  const beam = slab([[0.14, 0.17], [0.1, -0.12], [-0.22, -0.2], [-0.26, 0.17]], w * 2, powder, 0.02);
  beam.position.set(x, f.bumperY, 0);
  const shackle = (s) => {
    const t = new Mesh(new TorusGeometry(0.036, 0.012, 8, 18), shackleRed);
    t.rotation.y = Math.PI / 2;
    t.position.set(x + 0.17, f.bumperY - 0.07, s * 0.44);
    t.castShadow = true;
    return t;
  };
  const skid = box(0.34, 0.03, 0.8, ribbed, x - 0.12, f.bumperLow - 0.04, 0);
  skid.rotation.z = 0.25;
  return group(
    beam,
    skid,
    box(0.03, 0.15, 0.5, ribbed, x + 0.135, f.bumperY + 0.03, 0),
    box(0.02, 0.05, 0.24, steel, x + 0.155, f.bumperY + 0.03, 0),
    shackle(1),
    shackle(-1),
    roundLamp(x + 0.04, f.bumperY + 0.24, w - 0.14, 0.058),
    roundLamp(x + 0.04, f.bumperY + 0.24, -(w - 0.14), 0.058),
    rearStep(f),
  );
}

/** A round tube step along each side, bent back to the body at both ends, with step pads. */
function tubeSteps(f) {
  const y = f.stepY - 0.02;
  return side((s) => {
    const z = s * (f.stepZ + 0.02);
    const zb = s * (f.stepZ - 0.12);
    const g = group(
      tube([f.stepFront - 0.08, y, z], [f.stepBack + 0.08, y, z], 0.038, powder),
      bentTube([[f.stepFront - 0.08, y, z], [f.stepFront + 0.0, y + 0.01, (z + zb) / 2], [f.stepFront + 0.02, y + 0.02, zb]], 0.038, powder),
      bentTube([[f.stepBack + 0.08, y, z], [f.stepBack + 0.0, y + 0.01, (z + zb) / 2], [f.stepBack - 0.02, y + 0.02, zb]], 0.038, powder),
    );
    [f.stepFront - 0.35, (f.stepFront + f.stepBack) / 2, f.stepBack + 0.35].forEach((px) => g.add(box(0.16, 0.012, 0.07, rubber, px, y + 0.04, z)));
    return g;
  });
}

/** Rock sliders: a square steel rail low along each sill, with kick-outs and body brackets. */
function rockSliders(f) {
  const y = f.stepY - 0.06;
  const len = f.stepFront - f.stepBack + 0.1;
  const mid = (f.stepFront + f.stepBack) / 2;
  return side((s) => {
    const z = s * (f.stepZ - 0.01);
    const g = group(box(len, 0.075, 0.075, powder, mid, y, z));
    // Kick-outs: a second rail standing off the first, and plates between.
    g.add(tube([f.stepFront - 0.25, y + 0.01, z], [f.stepFront - 0.4, y + 0.02, z + s * 0.1], 0.025, powder));
    g.add(tube([f.stepBack + 0.25, y + 0.01, z], [f.stepBack + 0.4, y + 0.02, z + s * 0.1], 0.025, powder));
    g.add(tube([f.stepFront - 0.4, y + 0.02, z + s * 0.1], [f.stepBack + 0.4, y + 0.02, z + s * 0.1], 0.025, powder));
    [f.stepFront - 0.2, mid, f.stepBack + 0.2].forEach((bx) => g.add(box(0.06, 0.08, 0.14, powder, bx, y + 0.05, s * (f.stepZ - 0.1))));
    return g;
  });
}

/** Snorkel with a cyclone pre-cleaner (a drum with a cap) in place of the ram head. */
function preCleanerSnorkel(f) {
  const g = PART_BUILDERS.snorkel(f);
  // Swap the ram head (the slab, second child) for the pre-cleaner.
  const head = g.children[1];
  g.remove(head);
  const zp = -(f.pillarZ + 0.11);
  const xTop = f.roofFront + 0.12;
  const yTop = f.roof + 0.08;
  const drum = new Mesh(new CylinderGeometry(0.085, 0.085, 0.16, 24), powder);
  drum.position.set(xTop, yTop + 0.1, zp);
  drum.castShadow = true;
  const cap = new Mesh(new CylinderGeometry(0.05, 0.1, 0.05, 24), ribbed);
  cap.position.set(xTop, yTop + 0.205, zp);
  const bowl = new Mesh(new CylinderGeometry(0.095, 0.095, 0.02, 24), ribbed);
  bowl.position.set(xTop, yTop + 0.03, zp);
  g.add(drum, cap, bowl);
  return g;
}

/** Wide "pocket" flares with bolt heads round the rim. */
function pocketFlares(f) {
  const one = (x, s) => {
    const r = (x > 0 ? f.archTop : f.archTopR) - f.wheelR;
    const g = group(arch(r - 0.01, r + 0.1, 0.05, Math.PI - 0.08, 0.13, powder));
    for (let i = 0; i < 9; i += 1) {
      const a = 0.12 + (i * (Math.PI - 0.3)) / 8;
      const bolt = new Mesh(new CylinderGeometry(0.009, 0.009, 0.02, 6), chrome);
      bolt.rotation.x = Math.PI / 2;
      bolt.position.set(Math.cos(a) * (r + 0.065), Math.sin(a) * (r + 0.065), 0.075);
      g.add(bolt);
    }
    g.position.set(x, f.wheelR, s * (f.sillZ + 0.03));
    if (s < 0) g.rotation.y = Math.PI;
    return g;
  };
  return group(one(f.axleF, 1), one(f.axleF, -1), one(f.axleR, 1), one(f.axleR, -1));
}

/** Two louvred vents on the bonnet instead of a scoop. */
function ventedBonnet(f) {
  const g = new Group();
  [0.33, -0.33].forEach((z) => {
    g.add(box(0.36, 0.025, 0.24, gloss, 0, 0.012, z));
    for (let i = 0; i < 5; i += 1) g.add(box(0.025, 0.02, 0.2, trim, -0.12 + i * 0.06, 0.03, z));
  });
  g.position.set(f.bonnetX - 0.12, f.bonnetY + f.bonnetSlope * 0.12, 0);
  g.rotation.z = Math.atan(f.bonnetSlope);
  return g;
}

/** Platform rack with raised side rails: a basket. */
function basketRack(f) {
  const g = PART_BUILDERS['roof-rack'](f);
  const y = f.roof + 0.2;
  const z = f.roofHalfW - 0.02;
  const xf = f.roofFront - 0.02;
  const xb = f.roofBack + 0.04;
  [1, -1].forEach((s) => {
    g.add(tube([xf, y, s * z], [xb, y, s * z], 0.018, powder));
    for (let x = xf; x >= xb - 0.001; x -= (xf - xb) / 4) g.add(tube([x, f.roof + 0.1, s * z], [x, y, s * z], 0.014, powder));
  });
  g.add(tube([xb, y, z], [xb, y, -z], 0.018, powder));
  return g;
}

/** Two cross bars on feet. */
function crossBars(f) {
  const y = f.roof + 0.08;
  const z = f.roofHalfW - 0.02;
  const g = new Group();
  [f.roofFront - 0.18, f.roofBack + 0.22].forEach((x) => {
    g.add(box(0.06, 0.03, z * 2 + 0.12, powder, x, y, 0));
    g.add(box(0.07, y - f.roof + 0.03, 0.06, powder, x, f.roof - 0.01 + (y - f.roof) / 2, z));
    g.add(box(0.07, y - f.roof + 0.03, 0.06, powder, x, f.roof - 0.01 + (y - f.roof) / 2, -z));
  });
  return g;
}

/** The roller shutter with two load bars across it. */
function shutterWithBars(f) {
  const g = PART_BUILDERS['roller-shutter'](f);
  const w = f.bedHalfW + 0.04;
  const y = f.bedRail + 0.17;
  [f.cabBack - 0.45, f.bedBack + 0.35].forEach((x) => {
    g.add(box(0.05, 0.03, w * 2 + 0.04, powder, x, y, 0));
    g.add(box(0.05, 0.14, 0.04, powder, x, f.bedRail + 0.1, w));
    g.add(box(0.05, 0.14, 0.04, powder, x, f.bedRail + 0.1, -w));
  });
  return g;
}

/** A low hard lid over the bed, with a small spoiler at the tailgate. */
function sportLid(f) {
  const x0 = f.cabBack - 0.04;
  const x1 = f.bedBack + 0.02;
  const len = x0 - x1;
  const w = (f.bedHalfW + 0.06) * 2;
  const lid = slab([[0, 0], [0, 0.07], [-len + 0.1, 0.09], [-len, 0.05], [-len, 0]], w, paint, 0.02);
  lid.position.set(x0, f.bedRail, 0);
  const spoiler = box(0.12, 0.02, w - 0.1, paint, x1 + 0.08, f.bedRail + 0.14, 0);
  spoiler.rotation.z = 0.25;
  return group(lid, spoiler, side((s) => box(0.08, 0.06, 0.02, trim, x1 + 0.1, f.bedRail + 0.11, s * (w / 2 - 0.08))));
}

/** The winch with steel cable in place of synthetic rope. */
function winchWith(rope) {
  return (f) => {
    const g = PART_BUILDERS.winch(f);
    // The drum (first child) carries the rope's colour.
    g.children[0].material = rope;
    return g;
  };
}

const PART_VERSIONS = {
  bumper: { 'winch-bumper': winchBumper, 'nudge-bar': nudgeBar },
  'side-step': { tube: tubeSteps, slider: rockSliders },
  snorkel: { 'pre-cleaner': preCleanerSnorkel },
  'fender-flare': { pocket: pocketFlares },
  'bonnet-hood': { vented: ventedBonnet },
  'roof-rack': { basket: basketRack, bars: crossBars },
  'roller-shutter': { bars: shutterWithBars },
  canopy: { 'sport-lid': sportLid },
  winch: { synthetic: winchWith(ropeRed), steel: winchWith(steel) },
  'roll-bar': { braced: PART_BUILDERS['roll-bar'] },
};

/**
 * Recolour a built part for its finish. Black is how parts are drawn; stainless
 * swaps the black powder coat (and a real model's metal) for polished steel;
 * body colour paints it; black on a painted part (canopy, bonnet) makes it gloss black.
 */
function applyFinish(node, finish) {
  if (!finish) return node;
  node.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    const m = o.material;
    if (finish === 'silver' && (m === powder || m.userData.partMetal)) o.material = polished;
    else if (finish === 'body' && (m === powder || m === gloss || m.userData.partMetal)) o.material = paint;
    else if (finish === 'black' && m === paint) o.material = gloss;
  });
  return node;
}

/**
 * How slot `key` is built on the car on stage, as `look` ({ version, finish })
 * asks. The slot's first version is its real model when the car's file has one,
 * else the drawn part; other versions are drawn.
 */
function partBuilder(key, models, look) {
  const version = look && look.version;
  const other = version && PART_VERSIONS[key] && PART_VERSIONS[key][version];
  let build = other || null;
  if (!build) {
    const pieces = PART_MODELS[key];
    build = pieces && pieces.every((p) => models[p.model]) ? (f) => group(...pieces.map((p) => fitModel(models[p.model], p, f))) : PART_BUILDERS[key];
  }
  if (!build) return null;
  return (f) => applyFinish(build(f), look && look.finish);
}

/** Not a bolt-on: a lift kit raises the body and fits taller tyres. */
const LIFT_KEY = 'lift-kit';
const LIFT_BODY = 0.13;
/** Share of the full lift each lift-kit version gives (the 3-inch kit is the full one). */
const LIFT_VERSIONS = { '2-inch': 0.67, '3-inch': 1 };
const LIFT_WHEEL = 1.1;
/** How far above its place a newly fitted part starts. */
const PART_DROP = 0.35;

/**
 * Where the camera goes when a slot is chosen or a part is fitted: close in on
 * that part, centred on screen. [turn around the car (0 = straight at the front,
 * + towards its right side), height angle from straight down, distance as a
 * share of the whole-car distance, the point to aim at (x along the car, front
 * +; y up from the floor; z across, right +)]. No point = the middle of the car.
 * Points measured from the fitted part models (and the front-right wheel).
 * 'paint' is the whole-car view the "Whole car" button goes back to.
 */
const FOCUS = {
  paint: [0.78, 1.3, 1],
  bumper: [0.4, 1.36, 0.5, [2.3, 0.85, 0]],
  winch: [0.25, 1.42, 0.4, [2.75, 0.7, 0]],
  'bonnet-hood': [0.5, 1.0, 0.46, [1.7, 1.4, 0]],
  snorkel: [-0.8, 1.25, 0.44, [1.4, 1.5, -0.85]],
  'fender-flare': [1.05, 1.36, 0.44, [1.6, 0.85, 0.85]],
  wheels: [1.2, 1.42, 0.4, [1.6, 0.54, 0.79]],
  'side-step': [1.5, 1.4, 0.5, [0.05, 0.55, 0.95]],
  'lift-kit': [1.35, 1.45, 0.8],
  'roll-bar': [2.4, 1.1, 0.5, [-1.6, 1.65, 0]],
  'roller-shutter': [2.55, 1.0, 0.5, [-1.8, 1.4, 0]],
  canopy: [2.3, 1.15, 0.55, [-1.8, 1.6, 0]],
  'roof-rack': [0.95, 1.12, 0.5, [-0.2, 2.0, 0]],
};

// ── the garage ──────────────────────────────────────────────────────────────
// A bright, modern AUTOBACS service workshop: white walls and ceiling with flush
// LED panels and long light lines over the car, a light epoxy floor, the real
// logo in a lightbox on a graphite feature wall, a glass sectional door letting
// daylight in, a two-post lift, red tool chests under a tool board, a tyre rack,
// a wheel balancer, a tyre changer and a work bench.

const ROOM_X = 8.5; // half the room's width (along the car)
const ROOM_Z = 8.5; // half its depth
const ROOM_H = 5.0;
const PLINTH_H = 0.16; // the display platform the car stands on

/** The display platform: a rounded rectangle round the car's footprint. */
const DECK_L = 6.6;
const DECK_W = 3.4;
const DECK_R = 0.32;

/** Long LED light lines flush in the ceiling over the car (running across it), and their length. */
const STRIP_XS = [-3.6, -2.4, -1.2, 0, 1.2, 2.4, 3.6];
const STRIP_LEN = 4.4;
/** Square LED panels over the rest of the room, on a 2.4 m grid. */
const PANEL_STEP = 2.4;

/** Daylight LEDs, as their full-on colour. */
const BULB = '#f6f9ff';

/** The graphite feature wall behind the car (-Z), from x0 to x1. */
const FEATURE_X0 = -7.2;
const FEATURE_X1 = 1.4;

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

const SANS = "'Helvetica Neue', Arial, sans-serif";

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

/** Fresh white wall paint, faintly textured. */
function paintedWall(g, w, h) {
  g.fillStyle = '#f1f0ec';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, 71, 2500, 0.05, 0.05);
}

/** Light grey workshop epoxy with fine flecks, a saw-cut joint at the edges: 3 m × 3 m. */
function epoxyFloor(g, w, h) {
  g.fillStyle = '#878b8f';
  g.fillRect(0, 0, w, h);
  const rand = rng(73);
  for (let i = 0; i < 9000; i += 1) {
    const v = rand();
    g.fillStyle = v < 0.4 ? 'rgba(60,64,68,0.35)' : v < 0.8 ? 'rgba(235,238,240,0.4)' : 'rgba(120,130,140,0.4)';
    g.fillRect(rand() * w, rand() * h, 1 + rand() * 1.5, 1 + rand());
  }
  g.fillStyle = 'rgba(70,72,74,0.55)';
  g.fillRect(0, 0, w, 2);
  g.fillRect(0, 0, 2, h);
}

/** Graphite composite panels, 1.2 m × 2.4 m with fine joints: 2.4 m × 2.4 m. */
function graphitePanels(g, w, h) {
  g.fillStyle = '#2d3135';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, 79, 3000, 0.12, 0.05);
  g.fillStyle = '#1b1e21';
  g.fillRect(0, 0, 3, h);
  g.fillRect(w / 2 - 1.5, 0, 3, h);
  g.fillRect(0, 0, w, 3);
}

/** The platform's top: graphite with a fine knurl. */
function deckTop(g, w, h) {
  g.fillStyle = '#34373b';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.04)';
  g.lineWidth = 1;
  for (let k = -h; k < w; k += 8) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k + h, h);
    g.moveTo(k + h, 0);
    g.lineTo(k, h);
    g.stroke();
  }
  speckle(g, w, h, 83, 2000, 0.1, 0.04);
}

/** A sectional garage door: aluminium frames, frosted glass with daylight behind. */
function glassDoor(g, w, h) {
  g.fillStyle = '#c7cbce';
  g.fillRect(0, 0, w, h);
  const rows = 5;
  const cols = 4;
  const rh = h / rows;
  const cw = w / cols;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = c * cw + 8;
      const y = r * rh + 8;
      const grad = g.createLinearGradient(0, y, 0, y + rh - 16);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(1, '#dfe8ef');
      g.fillStyle = grad;
      g.fillRect(x, y, cw - 16, rh - 16);
    }
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, (r + 1) * rh - 3, w, 3);
  }
}

/** Pegboard with tools hung on it. */
function toolBoard(g, w, h) {
  g.fillStyle = '#d5d8db';
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(60,64,68,0.35)';
  for (let x = 8; x < w; x += 16) for (let y = 8; y < h; y += 16) g.fillRect(x - 1.5, y - 1.5, 3, 3);
  const rand = rng(89);
  const dark = '#30343a';
  const red = '#c4211c';
  g.lineCap = 'round';
  g.shadowColor = 'rgba(0,0,0,0.35)';
  g.shadowOffsetX = 3;
  g.shadowOffsetY = 4;
  g.shadowBlur = 4;
  // Spanners, longest first.
  for (let k = 0; k < 10; k += 1) {
    const x = 40 + k * 34;
    const len = 150 - k * 8;
    g.strokeStyle = '#9aa0a6';
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(x, 50);
    g.lineTo(x, 50 + len);
    g.stroke();
    g.fillStyle = '#9aa0a6';
    g.beginPath();
    g.arc(x, 46, 11, 0, Math.PI * 2);
    g.fill();
  }
  // Screwdrivers.
  for (let k = 0; k < 8; k += 1) {
    const x = 430 + k * 30;
    g.strokeStyle = '#b7bcc1';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, 110);
    g.lineTo(x, 190);
    g.stroke();
    g.strokeStyle = k % 2 ? red : '#f2b705';
    g.lineWidth = 14;
    g.beginPath();
    g.moveTo(x, 50);
    g.lineTo(x, 110);
    g.stroke();
  }
  // Hammers and pliers.
  for (let k = 0; k < 3; k += 1) {
    const x = 720 + k * 70;
    g.strokeStyle = k === 1 ? dark : '#8a5a35';
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(x, 60);
    g.lineTo(x, 200);
    g.stroke();
    g.fillStyle = dark;
    g.fillRect(x - 28, 44, 56, 22);
  }
  for (let k = 0; k < 4; k += 1) {
    const x = 60 + k * 90;
    g.strokeStyle = red;
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(x, 300);
    g.lineTo(x - 14, 360);
    g.moveTo(x, 300);
    g.lineTo(x + 14, 360);
    g.stroke();
    g.strokeStyle = '#9aa0a6';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(x, 300);
    g.lineTo(x, 262);
    g.stroke();
  }
  // Socket rails.
  for (let r = 0; r < 2; r += 1) {
    g.fillStyle = red;
    g.fillRect(430, 250 + r * 60, 300, 10);
    for (let k = 0; k < 14; k += 1) {
      g.fillStyle = '#b7bcc1';
      const s = 10 + k * 1.2;
      g.fillRect(438 + k * 21, 250 + r * 60 - s, 14, s);
    }
  }
  // Torque wrench and a level.
  g.strokeStyle = dark;
  g.lineWidth = 12;
  g.beginPath();
  g.moveTo(780, 280);
  g.lineTo(990, 280);
  g.stroke();
  g.fillStyle = '#f2b705';
  g.fillRect(780, 330, 210, 20);
  g.shadowBlur = 0;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 0;
  void rand;
}

/** The logo's three slanted bars (green, white, grey) as a repeating wall band. */
function brandBand(g, w, h) {
  g.clearRect(0, 0, w, h);
  const bw = w * 0.27;
  const slant = h * 0.45;
  [['#0a5c33', null], ['#ffffff', '#9ea3a8'], ['#7d8287', null]].forEach(([fill, stroke], i) => {
    const x = w * 0.02 + i * (bw + w * 0.04);
    g.beginPath();
    g.moveTo(x + slant, 4);
    g.lineTo(x + bw + slant, 4);
    g.lineTo(x + bw, h - 4);
    g.lineTo(x, h - 4);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = 3;
      g.stroke();
    }
  });
}

/** A line of lettering in the brand green on a clear background. */
function wallText(text) {
  return (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#0a5c33';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${Math.round(h * 0.62)}px ${SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.12)}px`;
    g.fillText(text, w / 2, h / 2 + 2);
  };
}

/** A hanging bay sign. */
function baySign(text) {
  return (g, w, h) => {
    g.fillStyle = ACCENT;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${Math.round(h * 0.5)}px ${SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = `${Math.round(h * 0.08)}px`;
    g.fillText(text, w / 2, h / 2 + 2);
  };
}

/**
 * The real AUTOBACS logo (assets/autobacs-logo.png, inlined by the build) on a
 * white lightbox face. The logo draws in once the image has decoded; `onLoad`
 * asks for a redraw then.
 */
function logoTexture(onLoad) {
  const t = canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
  });
  const img = new Image();
  img.onload = () => {
    const c = t.image;
    const g = c.getContext('2d');
    const scale = Math.min((c.width * 0.9) / img.width, (c.height * 0.82) / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
    t.needsUpdate = true;
    onLoad();
  };
  img.src = LOGO_URL;
  return t;
}

/**
 * The garage's reflection map: what the paint, glass, chrome and floor mirror —
 * the same room, simplified: white walls and ceiling, the graphite feature wall,
 * the LED lines and panels as hot bars and squares, and the glass door's
 * daylight. Rendered once into a blurred map, so it is free per frame and is
 * most of what lights the room.
 */
function garageEnvironment(renderer) {
  const env = new Scene();
  const y0 = -(PLINTH_H + 0.95); // centred on the car's middle, not the floor
  const face = (hex, k) => new MeshBasicMaterial({ color: new Color(hex).multiplyScalar(k), side: BackSide });
  const wall = face('#f1f0ec', 0.85);
  // BoxGeometry faces: +x, -x, +y, -y, +z, -z.
  env.add(box(ROOM_X * 2, ROOM_H, ROOM_Z * 2, [wall, wall, face('#f4f4f2', 0.8), face('#878b8f', 0.5), wall, wall], 0, y0 + ROOM_H / 2, 0));
  const graphite = new MeshBasicMaterial({ color: new Color('#2d3135').multiplyScalar(0.6) });
  env.add(box(FEATURE_X1 - FEATURE_X0, ROOM_H, 0.05, graphite, (FEATURE_X0 + FEATURE_X1) / 2, y0 + ROOM_H / 2, -ROOM_Z + 0.05));
  env.add(box(ROOM_X * 2, 1.1, 0.05, graphite, 0, y0 + 0.55, ROOM_Z - 0.05));
  const hot = new MeshBasicMaterial({ color: new Color(BULB).multiplyScalar(10) });
  STRIP_XS.forEach((x) => env.add(box(0.1, 0.03, STRIP_LEN, hot, x, y0 + ROOM_H - 0.05, 0)));
  const panel = new MeshBasicMaterial({ color: new Color(BULB).multiplyScalar(6) });
  ceilingPanels().forEach(([x, z]) => env.add(box(0.6, 0.03, 0.6, panel, x, y0 + ROOM_H - 0.05, z)));
  const day = new MeshBasicMaterial({ color: new Color('#ffffff').multiplyScalar(2.2) });
  env.add(box(0.05, 3.8, 4.6, day, -ROOM_X + 0.06, y0 + 1.9, DOOR_Z));
  const pmrem = new PMREMGenerator(renderer);
  const map = pmrem.fromScene(env, 0.02).texture;
  pmrem.dispose();
  env.traverse((o) => {
    if (o.isMesh) o.geometry.dispose();
  });
  return map;
}

/** The glass door's middle, along the left wall (-X). */
const DOOR_Z = -1.2;

/** Where the square ceiling panels go: the 2.4 m grid, except over the car's light lines. */
function ceilingPanels() {
  const out = [];
  for (let x = -PANEL_STEP * 3; x <= PANEL_STEP * 3 + 1e-6; x += PANEL_STEP) {
    for (let z = -PANEL_STEP * 3; z <= PANEL_STEP * 3 + 1e-6; z += PANEL_STEP) {
      if (Math.abs(x) < 4.4 && Math.abs(z) < STRIP_LEN / 2 + 0.6) continue;
      out.push([x, z]);
    }
  }
  return out;
}

/**
 * Builds the workshop round the car. Walls: the graphite feature wall behind the
 * car (-Z) with the logo lightbox and a tyre rack beside it; the glass door and
 * the two-post lift on the left (-X); red tool chests under a tool board, the
 * clock and posters on the right (+X); the work bench, oil shelf and compressor
 * in front (+Z). Every wall has a graphite dado with the brand's green line.
 * Pieces that share a material are joined (a few dozen draw calls in all) and
 * nothing in the room casts a shadow: only the car does, onto the deck and floor.
 * Returns setLight(panels, lines, deck), each 0–1, for the opening and night mode.
 */
function buildGarage(scene, onChange) {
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
  const red = new MeshStandardMaterial({ color: '#c3201b', metalness: 0.35, roughness: 0.3 });
  const steelGrey = new MeshStandardMaterial({ color: '#5c6167', metalness: 0.5, roughness: 0.4 });
  const black = new MeshStandardMaterial({ color: '#1c1e20', metalness: 0.3, roughness: 0.45 });
  const yellow = new MeshStandardMaterial({ color: '#f2b705', roughness: 0.45 });

  // Walls, a graphite dado with the brand line, the floor and the ceiling.
  const wallMat = new MeshStandardMaterial({ map: canvasTexture(256, 256, paintedWall, ROOM_X, ROOM_H / 2), roughness: 0.9, envMapIntensity: 0.9 });
  add(
    wallAt(wallMat, ROOM_X * 2, [0, ROOM_H / 2, -ROOM_Z], 0),
    wallAt(wallMat, ROOM_Z * 2, [ROOM_X, ROOM_H / 2, 0], -Math.PI / 2),
    wallAt(wallMat, ROOM_Z * 2, [-ROOM_X, ROOM_H / 2, 0], Math.PI / 2),
    wallAt(wallMat, ROOM_X * 2, [0, ROOM_H / 2, ROOM_Z], Math.PI),
  );
  const graphite = new MeshStandardMaterial({ map: canvasTexture(512, 512, graphitePanels, 1, 1), roughness: 0.55, metalness: 0.2, envMapIntensity: 0.7 });
  const brandGreen = new MeshStandardMaterial({ color: ACCENT, roughness: 0.4 });
  const lineGrey = new MeshStandardMaterial({ color: '#9ea3a8', roughness: 0.4 });
  const dadoMat = new MeshStandardMaterial({ color: '#2d3135', roughness: 0.5, metalness: 0.2, envMapIntensity: 0.7 });
  for (const side of ['-z', '+z', '-x', '+x']) {
    const len = side.endsWith('z') ? ROOM_X * 2 : ROOM_Z * 2;
    add(onWall(box(len, 1.1, 0.02, dadoMat, 0, 0, 0), side, 0, 0.55, 0.012));
    add(onWall(box(len, 0.08, 0.025, brandGreen, 0, 0, 0), side, 0, 1.17, 0.014));
    add(onWall(box(len, 0.035, 0.025, lineGrey, 0, 0, 0), side, 0, 1.25, 0.014));
  }
  // The logo's bars as a band round the top of the white walls, and the brand line on the front wall.
  const bandMat = new MeshStandardMaterial({ map: canvasTexture(512, 64, brandBand, 1, 1), transparent: true, roughness: 0.6 });
  for (const side of ['-z', '+z', '-x', '+x']) {
    const len = side.endsWith('z') ? ROOM_X * 2 : ROOM_Z * 2;
    const band = new Mesh(new PlaneGeometry(len, 0.32), bandMat);
    const uv = band.geometry.attributes.uv;
    for (let k = 0; k < uv.count; k += 1) uv.setX(k, uv.getX(k) * (len / 2.2));
    add(onWall(band, side, 0, 4.45, 0.015));
  }
  bandMat.map.wrapS = RepeatWrapping;
  const sloganMat = new MeshStandardMaterial({ map: canvasTexture(2048, 128, wallText('CAR ACCESSORIES  ·  FITMENT  ·  SERVICE')), transparent: true, roughness: 0.6 });
  add(onWall(new Mesh(new PlaneGeometry(9.5, 0.6), sloganMat), '+z', 0, 3.65, 0.02));

  // The feature wall behind the car, full height, and a light line washing down it.
  const featureW = FEATURE_X1 - FEATURE_X0;
  const feature = box(featureW, ROOM_H, 0.04, graphite, (FEATURE_X0 + FEATURE_X1) / 2, ROOM_H / 2, -ROOM_Z + 0.04);
  graphite.map.repeat.set(featureW / 2.4, ROOM_H / 2.4);
  add(feature);

  const floorMat = new MeshStandardMaterial({ map: canvasTexture(512, 512, epoxyFloor, (ROOM_X * 2) / 3, (ROOM_Z * 2) / 3), roughness: 0.22, metalness: 0, envMapIntensity: 0.55 });
  const floor = new Mesh(new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  add(floor);

  const ceiling = new Mesh(new PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), new MeshStandardMaterial({ color: '#f3f3f1', roughness: 0.9 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ROOM_H;
  add(ceiling);

  // Light: long LED lines over the car, square panels over the rest, all flush.
  const ledMat = new MeshBasicMaterial({ color: BULB, toneMapped: false });
  const panelMat = new MeshBasicMaterial({ color: BULB, toneMapped: false });
  const trimMat = new MeshStandardMaterial({ color: '#d9dadc', metalness: 0.4, roughness: 0.4 });
  STRIP_XS.forEach((x) => add(box(0.08, 0.02, STRIP_LEN, ledMat, x, ROOM_H - 0.02, 0), box(0.14, 0.015, STRIP_LEN + 0.06, trimMat, x, ROOM_H - 0.008, 0)));
  ceilingPanels().forEach(([x, z]) => add(box(0.58, 0.02, 0.58, panelMat, x, ROOM_H - 0.02, z), box(0.64, 0.015, 0.64, trimMat, x, ROOM_H - 0.008, z)));

  // The display platform: graphite top, dark edge, a light line under its lip and its spill on the floor.
  const deckMats = [
    new MeshStandardMaterial({ map: canvasTexture(512, 256, deckTop, 1, 1), roughness: 0.55, metalness: 0.3, envMapIntensity: 0.6 }),
    new MeshStandardMaterial({ color: '#1e2124', metalness: 0.6, roughness: 0.3 }),
  ];
  const deck = new Mesh(flatExtrude(roundedRect(DECK_L, DECK_W, DECK_R), PLINTH_H - 0.035), deckMats);
  deck.position.y = 0.035;
  deck.receiveShadow = true;
  const plinthBase = new Mesh(flatExtrude(roundedRect(DECK_L - 0.12, DECK_W - 0.12, DECK_R - 0.06), 0.035), deckMats[1]);
  const lipMat = new MeshBasicMaterial({ color: BULB, toneMapped: false, transparent: true });
  const lipShape = roundedRect(DECK_L - 0.1, DECK_W - 0.1, DECK_R - 0.05);
  lipShape.holes.push(roundedRect(DECK_L - 0.14, DECK_W - 0.14, DECK_R - 0.07));
  const lip = new Mesh(flatExtrude(lipShape, 0.012), lipMat);
  lip.position.y = 0.012;
  const spillPad = 1.1;
  const glowMat = new MeshBasicMaterial({
    map: canvasTexture(256, 140, deckSpill(DECK_L, DECK_W, DECK_R, spillPad)),
    color: BULB,
    transparent: true,
    opacity: 0.3,
    blending: AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const glow = new Mesh(new PlaneGeometry(DECK_L + spillPad * 2, DECK_W + spillPad * 2), glowMat);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.004;
  add(deck, plinthBase, lip, glow);

  // Back wall (-Z): the logo lightbox on the feature wall, a tyre display rack beside it.
  const logoTex = logoTexture(onChange);
  const signMat = new MeshStandardMaterial({ map: logoTex, emissiveMap: logoTex, emissive: '#ffffff', emissiveIntensity: 0.85, roughness: 0.4 });
  const alu = new MeshStandardMaterial({ color: '#b9bdc1', metalness: 0.8, roughness: 0.3 });
  const SIGN_AT = -2.9;
  add(onWall(box(6.5, 1.66, 0.12, alu, 0, 0, 0), '-z', SIGN_AT, 3.1, 0.1));
  add(onWall(new Mesh(new PlaneGeometry(6.3, 1.54), signMat), '-z', SIGN_AT, 3.1, 0.165));
  // A slim light line under the lightbox, lighting the wall below it.
  add(onWall(box(6.0, 0.03, 0.03, ledMat, 0, 0, 0), '-z', SIGN_AT, 2.2, 0.08));

  const rackMat = new MeshStandardMaterial({ color: '#3a3f45', metalness: 0.6, roughness: 0.4 });
  const rackAt = 4.9;
  [0.95, 1.95, 2.95].forEach((y) => add(onWall(box(4.6, 0.05, 0.4, rackMat, 0, 0, 0), '-z', rackAt, y, 0.25)));
  [-2.25, 2.25].forEach((o) => add(onWall(box(0.06, 3.0, 0.4, rackMat, 0, 0, 0), '-z', rackAt + o, 1.5, 0.25)));
  [1.4, 2.4, 3.4].forEach((y) => {
    for (let k = 0; k < 5; k += 1) add(onWall(tyre(0.4, 0.26), '-z', rackAt - 1.76 + k * 0.88, y, 0.3));
  });

  // Left wall (-X): the glass sectional door with daylight, a bay sign over it,
  // and the two-post lift in the back corner with its yellow bay lines.
  const doorTex = canvasTexture(512, 512, glassDoor);
  const doorMat = new MeshStandardMaterial({ map: doorTex, emissiveMap: doorTex, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.3, metalness: 0.2 });
  add(onWall(new Mesh(new PlaneGeometry(4.6, 3.8), doorMat), '-x', -DOOR_Z, 1.9, 0.03));
  add(onWall(box(4.9, 0.18, 0.12, alu, 0, 0, 0), '-x', -DOOR_Z, 3.88, 0.06));
  [-1, 1].forEach((s) => add(onWall(box(0.12, 3.8, 0.1, alu, 0, 0, 0), '-x', -DOOR_Z + s * 2.36, 1.9, 0.05)));
  add(onWall(new Mesh(new PlaneGeometry(2.4, 0.5), new MeshStandardMaterial({ map: canvasTexture(512, 104, baySign('SERVICE')), roughness: 0.5 })), '-x', -DOOR_Z, 4.4, 0.04));

  const LIFT_X = -6.1;
  const LIFT_Z = [-5.9, -8.0];
  const liftMat = new MeshStandardMaterial({ color: '#2f5f8f', metalness: 0.4, roughness: 0.35 });
  LIFT_Z.forEach((z) => {
    add(box(0.36, 3.7, 0.32, liftMat, LIFT_X, 1.85, z), box(0.7, 0.04, 0.6, black, LIFT_X, 0.02, z));
    add(box(0.1, 3.4, 0.1, steelGrey, LIFT_X + 0.24, 1.75, z)); // carriage track
    // Two arms from each post, swung in under where a car would stand.
    [-1, 1].forEach((s) => {
      const arm = box(1.5, 0.09, 0.14, yellow, LIFT_X + s * 0.6, 0.18, z + (z > -7 ? -0.35 : 0.35));
      arm.rotation.y = s * 0.35 * (z > -7 ? 1 : -1);
      add(arm, box(0.16, 0.08, 0.16, black, LIFT_X + s * 1.25, 0.26, z + (z > -7 ? -0.6 : 0.6)));
    });
  });
  add(box(0.3, 0.3, Math.abs(LIFT_Z[1] - LIFT_Z[0]) + 0.3, liftMat, LIFT_X, 3.85, (LIFT_Z[0] + LIFT_Z[1]) / 2));
  const bayLine = new MeshStandardMaterial({ color: '#f2b705', roughness: 0.5 });
  [-1, 1].forEach((s) => {
    add(box(5.4, 0.004, 0.08, bayLine, LIFT_X, 0.002, -6.95 + s * 1.5));
  });
  add(box(0.08, 0.004, 3.0, bayLine, LIFT_X + 2.7, 0.002, -6.95));
  // A floor jack by the lift.
  add(box(0.9, 0.18, 0.34, red, -4.9, 0.12, -4.6), box(0.2, 0.2, 0.3, black, -4.5, 0.26, -4.6));
  const handle = box(1.1, 0.04, 0.04, steelGrey, -5.75, 0.45, -4.6);
  handle.rotation.z = -0.55;
  add(handle);

  // Right wall (+X): red tool chests under a tool board, the clock and two posters,
  // a wheel balancer and a tyre changer by the back corner.
  const boardMat = new MeshStandardMaterial({ map: canvasTexture(1024, 384, toolBoard), roughness: 0.75 });
  add(onWall(new Mesh(new PlaneGeometry(4.4, 1.65), boardMat), '+x', 0, 2.15, 0.03));
  add(onWall(box(4.5, 0.06, 0.06, alu, 0, 0, 0), '+x', 0, 3.0, 0.04));
  for (let k = 0; k < 4; k += 1) {
    const along = -1.65 + k * 1.1;
    add(onWall(box(1.04, 1.0, 0.6, red, 0, 0, 0), '+x', along, 0.58, 0.32));
    add(onWall(box(1.08, 0.04, 0.64, black, 0, 0, 0), '+x', along, 1.1, 0.32));
    add(onWall(box(1.04, 0.06, 0.6, black, 0, 0, 0), '+x', along, 0.06, 0.32));
    for (let d = 0; d < 5; d += 1) add(onWall(box(0.8, 0.02, 0.02, alu, 0, 0, 0), '+x', along, 0.24 + d * 0.17, 0.63));
  }
  const clock = onWall(new Mesh(new CircleGeometry(0.32, 40), new MeshStandardMaterial({ map: canvasTexture(256, 256, clockFace), roughness: 0.4 })), '+x', 0, 3.7, 0.04);
  add(clock, onWall(new Mesh(new CircleGeometry(0.36, 40), black), '+x', 0, 3.7, 0.03));
  const posterMat = new MeshStandardMaterial({ map: canvasTexture(1024, 384, posters), roughness: 0.6 });
  [[0, -3.7], [3, 3.7]].forEach(([i, along]) => {
    add(onWall(box(1.36, 2.0, 0.04, alu, 0, 0, 0), '+x', along, 2.5, 0.03));
    add(onWall(posterPlane(i, 1.24, 1.86, posterMat), '+x', along, 2.5, 0.055));
  });

  // Wheel balancer: grey body, a wheel on its shaft, a hood over it.
  add(box(0.7, 0.9, 0.8, steelGrey, ROOM_X - 0.7, 0.45, -5.6), box(0.5, 0.3, 0.06, black, ROOM_X - 0.7, 1.05, -5.95));
  const shaft = new Mesh(new CylinderGeometry(0.03, 0.03, 0.4, 10), alu);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.set(ROOM_X - 0.7, 0.75, -5.05);
  const bWheel = tyre(0.34, 0.22);
  bWheel.position.set(ROOM_X - 0.7, 0.75, -4.95);
  add(shaft, bWheel);
  // Tyre changer: red body, upright column with its head, a tyre on the turntable.
  add(box(0.8, 0.8, 0.9, red, ROOM_X - 0.75, 0.4, -7.2), box(0.14, 1.3, 0.14, black, ROOM_X - 0.4, 1.45, -7.2), box(0.5, 0.1, 0.1, black, ROOM_X - 0.62, 2.05, -7.2));
  const turn = new Mesh(new CylinderGeometry(0.34, 0.34, 0.05, 20), alu);
  turn.position.set(ROOM_X - 0.8, 0.83, -7.2);
  const cWheel = tyre(0.36, 0.22);
  cWheel.rotation.x = Math.PI / 2;
  cWheel.position.set(ROOM_X - 0.8, 0.97, -7.2);
  add(turn, cWheel);

  // Front wall (+Z): work bench with a tool board, oil shelf, compressor, hose reel,
  // extinguisher, oil drums and a stack of tyres in the corner.
  const benchTop = new MeshStandardMaterial({ color: '#8a6a4a', roughness: 0.55 });
  const bx = -2.8; // along the wall as you face it
  add(onWall(box(3.4, 0.06, 0.75, benchTop, 0, 0, 0), '+z', bx, 0.95, 0.4));
  add(onWall(box(3.4, 0.8, 0.7, black, 0, 0, 0), '+z', bx, 0.5, 0.38));
  for (let k = 0; k < 6; k += 1) add(onWall(box(0.5, 0.02, 0.02, alu, 0, 0, 0), '+z', bx - 1.35 + k * 0.54, 0.62, 0.74));
  add(onWall(new Mesh(new PlaneGeometry(3.4, 1.28), boardMat), '+z', bx, 2.0, 0.03));

  const shelfX = 3.2;
  [0.1, 0.7, 1.3, 1.9].forEach((y) => add(onWall(box(1.8, 0.04, 0.45, rackMat, 0, 0, 0), '+z', shelfX, y, 0.25)));
  [-0.88, 0.88].forEach((o) => add(onWall(box(0.04, 2.1, 0.45, rackMat, 0, 0, 0), '+z', shelfX + o, 1.05, 0.25)));
  const cans = [red, yellow, new MeshStandardMaterial({ color: '#1f4f9a', metalness: 0.3, roughness: 0.4 }), brandGreen];
  const can = new CylinderGeometry(0.08, 0.08, 0.26, 12);
  [0.12, 0.72, 1.32].forEach((y, row) => {
    for (let k = 0; k < 7; k += 1) add(onWall(new Mesh(can, cans[(k + row) % cans.length]), '+z', shelfX - 0.75 + k * 0.24, y + 0.15, 0.25));
  });
  const reel = new Mesh(new TorusGeometry(0.22, 0.05, 8, 24), yellow);
  add(onWall(reel, '+z', 0.9, 2.2, 0.12), onWall(new Mesh(new CircleGeometry(0.25, 24), black), '+z', 0.9, 2.2, 0.03));
  const ext = new Mesh(new CylinderGeometry(0.1, 0.1, 0.55, 16), red);
  ext.position.set(-0.4, 0.95, ROOM_Z - 0.18);
  add(ext, box(0.06, 0.08, 0.06, black, -0.4, 1.27, ROOM_Z - 0.18));

  const tank = new Mesh(new CylinderGeometry(0.26, 0.26, 1.0, 18), red);
  tank.rotation.z = Math.PI / 2;
  tank.position.set(5.6, 0.36, ROOM_Z - 0.6);
  add(tank, box(0.4, 0.26, 0.34, steelGrey, 5.45, 0.74, ROOM_Z - 0.6));
  const drumMat = new MeshStandardMaterial({ color: '#1f4f9a', metalness: 0.4, roughness: 0.35 });
  [[-6.9, ROOM_Z - 0.6], [-6.25, ROOM_Z - 0.6], [-6.6, ROOM_Z - 1.2]].forEach(([x, z]) => {
    const d = new Mesh(new CylinderGeometry(0.29, 0.29, 0.88, 18), drumMat);
    d.position.set(x, 0.44, z);
    add(d);
  });
  for (let k = 0; k < 4; k += 1) {
    const t = tyre(0.38, 0.24);
    t.rotation.x = Math.PI / 2;
    t.position.set(-ROOM_X + 0.9, 0.12 + k * 0.25, ROOM_Z - 0.9);
    add(t);
  }

  // Join the room's pieces by material: a few dozen draw calls instead of hundreds.
  room.updateMatrixWorld(true);
  mergeByMaterial(room, room, new Set([floor, deck, lip, glow]));
  // Only the car casts a shadow; only the floor and deck receive one.
  room.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    o.receiveShadow = o === floor || o === deck;
  });

  const lit = new Color(BULB);
  return {
    /** Each 0–1: the ceiling panels, the light lines over the car, the platform's lip light and spill. */
    setLight(panels, lines, deckLight) {
      panelMat.color.copy(lit).multiplyScalar(panels);
      ledMat.color.copy(lit).multiplyScalar(lines);
      lipMat.opacity = deckLight;
      glowMat.opacity = 0.3 * deckLight;
      signMat.emissiveIntensity = 0.85 * Math.max(lines, 0.35);
      doorMat.emissiveIntensity = 0.55 * Math.max(panels, 0.15);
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
/** The point the camera aims at for a FOCUS preset: the part, or the middle of the car. */
function focusTarget(preset) {
  const at = preset[3];
  return at ? new Vector3(at[0], at[1], at[2]) : new Vector3(0, TARGET_Y, 0);
}

function focusPosition([turn, polar, share], target = new Vector3(0, TARGET_Y, 0)) {
  const sph = new Spherical(START_DISTANCE * share, polar, Math.PI / 2 - turn);
  return new Vector3().setFromSpherical(sph).add(target);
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
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  // Nothing that casts a shadow moves when the camera turns, so the shadow map is
  // redrawn only when the car or its parts change (shadowsStale), not every frame.
  renderer.shadowMap.autoUpdate = false;
  let shadowsStale = true;

  const scene = new Scene();
  scene.background = new Color('#eceeef');

  const camera = new PerspectiveCamera(40, 1, 0.1, 80);
  camera.position.copy(focusPosition(FOCUS.paint));

  // The garage's reflection map is what the paint, glass and chrome mirror, and
  // most of what lights the room.
  const ENV_LEVEL = 1.0;
  scene.environment = garageEnvironment(renderer);
  scene.environmentIntensity = ENV_LEVEL;
  const HEMI_LEVEL = 1.0;
  const hemi = new HemisphereLight('#ffffff', '#8f8c86', HEMI_LEVEL);
  scene.add(hemi);
  // The ceiling LEDs as light: one shadow-casting key straight down on the car, a
  // low fill from the front and a warm rim from behind. Four lights in all.
  const KEY_LEVEL = 2.0;
  const key = new DirectionalLight('#ffffff', KEY_LEVEL);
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
  const FILL_LEVEL = 0.7;
  const fill = new DirectionalLight('#ffffff', FILL_LEVEL);
  fill.position.set(6, 2.2, 3);
  const RIM_LEVEL = 0.5;
  const rim = new DirectionalLight('#eef4ff', RIM_LEVEL);
  rim.position.set(-6, 3, -6);
  scene.add(fill, rim);
  const studio = buildGarage(scene, () => redraw());

  /**
   * The opening: the workshop powers up — the ceiling panels flicker on, the room
   * fills with light, the platform's lip light glows — while the camera sweeps in from a
   * low angle to the opening view. Off when the phone asks for reduced motion.
   */
  const INTRO_S = 3.2;
  let intro = cfg.still ? null : { t: 0, camera: true };
  const introFrom = focusPosition([1.95, 1.42, 1.18]);
  const introTo = focusPosition(FOCUS.paint);
  if (intro) camera.position.copy(introFrom);
  // Night mode (0 = garage lights, 1 = lights down, the car's own lamps on), eased.
  let night = 0;
  let nightTarget = 0;
  /** Room light for opening time t (0–1; 1 once open) and the night level. */
  function lightLevels(t) {
    const l = roomLight(t, night);
    studio.setLight(l.panels, l.lines, l.deck);
    scene.environmentIntensity = ENV_LEVEL * l.env;
    hemi.intensity = HEMI_LEVEL * l.hemi;
    key.intensity = KEY_LEVEL * l.key;
    fill.intensity = FILL_LEVEL * l.fill;
    rim.intensity = RIM_LEVEL * l.rim;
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
    // Marked shown BEFORE the build goes on: applyWheels() and setParts() do nothing
    // while no car is shown, and the saved wheels must be on the very first frame
    // (setWheels() skips a setup it already holds, so the app's re-send cannot fix it).
    carShown = true;
    applyWheels();
    paint.color.set(currentPaint);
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
    drawn.forEach((w) => {
      w.userData.r = WHEEL_R;
      w.userData.w = 0.3;
    });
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
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  /**
   * How near, how far and how high the customer may move the camera round its
   * aim point. Whole car: anywhere round it, never through a wall. Close on a
   * part: nearer, but only on that part's side of the car (±70°), so turning
   * round the part never takes the camera through the body.
   */
  const ROOM_REACH = START_DISTANCE + 0.3;
  function limitsFor(target, side) {
    const off = Math.hypot(target.x, target.z);
    const maxDistance = side == null ? ROOM_REACH : Math.min(5, ROOM_REACH - off);
    return {
      minDistance: side == null ? 4.2 : 1.8,
      maxDistance,
      // Highest the camera may go: just under the roof beams and tube lights.
      minPolarAngle: Math.acos(Math.min(1, Math.max(0, (ROOM_H - 0.8 - target.y) / maxDistance))),
      minAzimuthAngle: side == null ? -Infinity : Math.atan2(Math.sin(side - 1.2), Math.cos(side - 1.2)),
      maxAzimuthAngle: side == null ? Infinity : Math.atan2(Math.sin(side + 1.2), Math.cos(side + 1.2)),
    };
  }
  /** While the camera glides, nothing clamps it (the glide's own path stays clear of the car). */
  const FREE = { minDistance: 0, maxDistance: Infinity, minPolarAngle: 0, minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity };
  const setLimits = (l) => Object.assign(controls, l);
  setLimits(limitsFor(controls.target, null));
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
    if (glide) {
      // Taken over mid-glide: the limits of where the camera is now aiming.
      const side = glide.side == null ? null : new Spherical().setFromVector3(camera.position.clone().sub(controls.target)).theta;
      setLimits(limitsFor(controls.target, side));
    }
    glide = null;
  });

  // Camera glide to the chosen part (see FOCUS). Cancelled the moment the customer drags.
  let glide = null;
  function focus(key) {
    const preset = FOCUS[key];
    if (!preset) return;
    if (intro) intro.camera = false;
    touched = true;
    controls.autoRotate = false;
    const target = focusTarget(preset);
    const side = preset[3] ? Math.PI / 2 - preset[0] : null;
    const limits = limitsFor(target, side);
    const end = focusPosition([preset[0], Math.max(preset[1], limits.minPolarAngle), preset[2]], target);
    if (cfg.still) {
      controls.target.copy(target);
      camera.position.copy(end);
      setLimits(limits);
      controls.update();
      redraw();
      return;
    }
    const from = new Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const goal = new Spherical().setFromVector3(end.clone().sub(target));
    // Turn the short way round.
    let dTheta = goal.theta - from.theta;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    setLimits(FREE);
    glide = { from, dTheta, goal, t: 0, fromTarget: controls.target.clone(), toTarget: target, side, limits };
    redraw();
  }

  // Fitted parts, by slot key. `fit` eases 0 → 1 so a new part grows into place.
  const fitted = new Map();
  let currentPaint = cfg.paint || '#a3151c';
  let wheelSetup = cleanWheelSetup(cfg.wheels);
  /** Version and finish of each slot, { slot: { version, finish } } (setLooks). */
  let looks = cleanLooks(cfg.looks);
  const lookSig = (k) => (looks[k] ? `${looks[k].version}/${looks[k].finish}` : '');
  const liftShare = () => LIFT_VERSIONS[looks[LIFT_KEY] && looks[LIFT_KEY].version] || 1;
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
    liftTarget = want.has(LIFT_KEY) && !stockView ? liftShare() : 0;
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
      // Gone, or now a different version or finish: taken off (and rebuilt below).
      if (!want.has(k) || entry.sig !== lookSig(k)) {
        body.remove(entry.node);
        fitted.delete(k);
      }
    });
    want.forEach((k) => {
      const build = partBuilder(k, models, looks[k]);
      if (!build || fitted.has(k)) return;
      // Wrapped, so the drop-in below moves the wrapper and never the part's own placement.
      const node = group(build(fit));
      // A new part drops into place from just above.
      node.position.y = cfg.still ? 0 : PART_DROP;
      node.visible = !stockView;
      body.add(node);
      fitted.set(k, { node, fit: cfg.still ? 1 : 0, sig: lookSig(k) });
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
      liftTarget = wanted.has(LIFT_KEY) && !stockView ? liftShare() : 0;
      applyWheels();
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

  /**
   * Draw the customer's wheels on the car (or put its own back). One wheel is
   * built and cloned onto the four pivots, so they share geometry; the car's own
   * wheel pieces stay on the pivot, hidden, for the stock look.
   */
  let wheelTemplate = null;
  function applyWheels() {
    if (!carShown) return;
    const custom = wheelSetup.design !== 'stock' && !stockView;
    if (wheelTemplate) {
      wheels.forEach((pivot) => {
        if (pivot.userData.custom) pivot.remove(pivot.userData.custom);
        pivot.userData.custom = null;
      });
      disposeWheel(wheelTemplate);
      wheelTemplate = null;
    }
    wheels.forEach((pivot) => pivot.children.forEach((c) => {
      c.visible = !custom;
    }));
    if (custom && wheels.length) {
      const first = wheels[0].userData;
      wheelTemplate = customWheel(wheelSetup, first.r || WHEEL_R, first.w || 0.27);
      wheels.forEach((pivot) => {
        const w = wheelTemplate.clone();
        // The outer face looks out of the car on both sides.
        if (pivot.position.z < 0) w.rotation.y = Math.PI;
        pivot.add(w);
        pivot.userData.custom = w;
      });
    }
    shadowsStale = true;
    redraw();
  }

  /** The version and finish of each fitted part; changed parts are rebuilt in place. */
  function setLooks(next) {
    looks = cleanLooks(next);
    setParts([...wanted]);
  }

  function setWheels(setup) {
    const next = cleanWheelSetup(setup);
    if (JSON.stringify(next) === JSON.stringify(wheelSetup)) return;
    wheelSetup = next;
    applyWheels();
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
      controls.target.lerpVectors(glide.fromTarget, glide.toTarget, e);
      camera.position.setFromSpherical(sph).add(controls.target);
      if (glide.t >= 1) {
        setLimits(glide.limits);
        glide = null;
      }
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
  window.showroom = { setParts, setLooks, setPaint, setWheels, setInsets, focus: focusFromApp, setView, tour: startTour, modelChunk, modelFailed: () => modelFailed('app-could-not-read') };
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
    if (msg.type === 'wheels') setWheels(msg.wheels);
    if (msg.type === 'looks') setLooks(msg.looks);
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
