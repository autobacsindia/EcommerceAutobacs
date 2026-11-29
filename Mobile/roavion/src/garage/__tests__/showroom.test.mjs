// The 3D showroom's pure logic: which parts sit together, what is saved on the
// phone, what "Add to cart" does, and that the WebView page cannot be injected.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SHOWROOM_CAR as car, findSlot, showroomCarBySlug, showroomCarFor, slotsInGroup, SLOT_GROUPS } from '../slots.ts';
import {
  displacedBy, emptyBuild, fitPart, fittedSlotKeys, paintHex, parseBuild, partCount, planCart, removePart, serializeBuild, setPaint,
} from '../build.ts';
import {
  MODEL_FAILED_SCRIPT, modelChunkScripts, setFocusScript, setInsetsScript, setPaintScript, setPartsScript, setViewScript, showroomConfig, showroomHtml,
  tourScript,
} from '../showroom/showroomHtml.ts';
import { SCENE_JS, SCENE_SOURCE_HASH } from '../showroom/sceneBundle.generated.ts';
import { firstOf, readFreshly, withRetry } from '../showroom/retry.ts';
import { roomLight } from '../showroom/roomLight.js';
import { sceneSourceHash } from '../../../scripts/build-showroom.mjs';
import { PARTS, PARTS_SCENE, turnAbout, turnBack } from '../../../scripts/build-showroom-model.mjs';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';

const part = (id, extra = {}) => ({ productId: id, slug: `p-${id}`, name: `Part ${id}`, image: '', needsOption: false, ...extra });

test('every slot is in a group, has a unique key, and only excludes real slots', () => {
  const keys = car.slots.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const s of car.slots) {
    assert.ok(SLOT_GROUPS.some((g) => g.key === s.group));
    assert.match(s.key, /^[a-z0-9-]+$/);
    for (const x of s.excludes) {
      assert.ok(findSlot(car, x), `${s.key} excludes unknown slot ${x}`);
      // Exclusion must be mutual, or the result would depend on tap order.
      assert.ok(findSlot(car, x).excludes.includes(s.key), `${x} must exclude ${s.key} back`);
    }
  }
  assert.equal(SLOT_GROUPS.flatMap((g) => slotsInGroup(car, g.key)).length, car.slots.length);
});

test('every slot has a 3D part in the scene, and the scene has no orphan parts', () => {
  const src = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const PART_BUILDERS = {'), src.indexOf('/** Not a bolt-on'));
  const inScene = [...block.matchAll(/^  '?([a-z-]+)'?: \(f\) =>/gm)].map((m) => m[1]);
  const expected = car.slots.map((s) => s.key).filter((k) => k !== 'lift-kit');
  assert.deepEqual([...inScene].sort(), [...expected].sort());
  assert.match(src, /const LIFT_KEY = 'lift-kit'/);
});

test('the committed 3D bundle matches its source (run `npm run build:showroom` if this fails)', () => {
  assert.equal(SCENE_SOURCE_HASH, sceneSourceHash());
  assert.ok(SCENE_JS.length > 100_000);
  assert.ok(!/<\/script/i.test(SCENE_JS), 'bundle must not be able to close its own <script> tag');
});

test('cars are found by slug or by garage make/model, case-insensitively', () => {
  assert.equal(showroomCarBySlug('toyota-hilux'), car);
  assert.equal(showroomCarBySlug('nope'), null);
  assert.equal(showroomCarBySlug(undefined), null);
  assert.equal(showroomCarFor(' toyota ', 'HILUX'), car);
  assert.equal(showroomCarFor('Toyota', 'Fortuner'), null);
  assert.equal(showroomCarFor('Toyota', undefined), null);
});

test('fitting replaces the part in the same slot', () => {
  let b = fitPart(car, emptyBuild(car), 'bumper', part('a'));
  b = fitPart(car, b, 'bumper', part('b'));
  assert.equal(partCount(b), 1);
  assert.equal(b.parts.bumper.productId, 'b');
});

test('a canopy pushes out the roll bar and roller shutter, and the other way round', () => {
  let b = emptyBuild(car);
  b = fitPart(car, b, 'roll-bar', part('r'));
  b = fitPart(car, b, 'roller-shutter', part('s'));
  b = fitPart(car, b, 'snorkel', part('n'));
  assert.deepEqual(displacedBy(car, b, 'canopy').sort(), ['roll-bar', 'roller-shutter']);
  b = fitPart(car, b, 'canopy', part('c'));
  assert.deepEqual(fittedSlotKeys(car, b).sort(), ['canopy', 'snorkel']);
  b = fitPart(car, b, 'roll-bar', part('r'));
  assert.deepEqual(fittedSlotKeys(car, b).sort(), ['roll-bar', 'snorkel']);
});

test('unknown slots and empty products change nothing; builds are never mutated', () => {
  const b0 = fitPart(car, emptyBuild(car), 'bumper', part('a'));
  const frozen = JSON.stringify(b0);
  assert.equal(fitPart(car, b0, 'spoiler-of-doom', part('x')), b0);
  assert.equal(fitPart(car, b0, 'snorkel', part('')), b0);
  assert.equal(removePart(b0, 'snorkel'), b0);
  fitPart(car, b0, 'snorkel', part('n'));
  removePart(b0, 'bumper');
  assert.equal(JSON.stringify(b0), frozen);
});

test('paint only accepts the car\'s own colours', () => {
  const b = emptyBuild(car);
  assert.equal(setPaint(car, b, 'black').paint, 'black');
  assert.equal(setPaint(car, b, 'chartreuse'), b);
  assert.equal(paintHex(car, { ...b, paint: 'gone' }), car.paints[0].hex);
});

test('a saved build round-trips', () => {
  let b = setPaint(car, emptyBuild(car), 'black');
  b = fitPart(car, b, 'bumper', part('a', { needsOption: true }));
  b = fitPart(car, b, 'winch', part('w'));
  assert.deepEqual(parseBuild(car, serializeBuild(b)), b);
});

test('a corrupt or hostile saved build is dropped piece by piece, never thrown', () => {
  const empty = emptyBuild(car);
  for (const raw of [null, undefined, '', 'not json', '42', 'null', '[]', '{"parts":7}', '{"parts":{"bumper":"x"}}']) {
    assert.deepEqual(parseBuild(car, raw), empty, String(raw));
  }
  const b = parseBuild(car, JSON.stringify({
    paint: '</script><script>alert(1)</script>',
    parts: {
      bumper: { productId: 'a', slug: 'a', name: 5, image: null, needsOption: 'yes' },
      'old-slot': { productId: 'z', slug: 'z' },
      snorkel: { productId: '', slug: 's' },
      // Saved together by an older version: only the first survives.
      'roll-bar': { productId: 'r', slug: 'r' },
      canopy: { productId: 'c', slug: 'c' },
    },
  }));
  assert.equal(b.paint, empty.paint);
  assert.deepEqual(fittedSlotKeys(car, b).sort(), ['bumper', 'roll-bar']);
  assert.deepEqual(b.parts.bumper, { productId: 'a', slug: 'a', name: '', image: '', needsOption: false });
});

test('a build stores no price', () => {
  const b = fitPart(car, emptyBuild(car), 'bumper', { ...part('a'), price: 999 });
  assert.ok(!/price/i.test(serializeBuild(parseBuild(car, serializeBuild(b)))));
});

test('add to cart: skips what is already in the cart and holds back parts that need an option', () => {
  let b = emptyBuild(car);
  b = fitPart(car, b, 'bumper', part('a'));
  b = fitPart(car, b, 'snorkel', part('b'));
  b = fitPart(car, b, 'roll-bar', part('c', { needsOption: true }));
  const first = planCart(car, b, []);
  assert.deepEqual(first.add.map((p) => p.productId).sort(), ['a', 'b']);
  assert.deepEqual(first.needOption.map((p) => p.productId), ['c']);

  // Same tap twice / retry after "a" went through: "a" is not added again.
  const retry = planCart(car, b, ['a']);
  assert.deepEqual(retry.add.map((p) => p.productId), ['b']);
  assert.deepEqual(retry.alreadyInCart.map((p) => p.productId), ['a']);

  // Once the customer chose an option on the product page, it is simply in the cart.
  const done = planCart(car, b, ['a', 'b', 'c']);
  assert.deepEqual([done.add.length, done.needOption.length, done.alreadyInCart.length], [0, 0, 3]);
  assert.deepEqual(planCart(car, emptyBuild(car), ['a']), { add: [], alreadyInCart: [], needOption: [] });
});

test('nothing from a build can become markup or script in the 3D page', () => {
  const evil = '</script><script>alert(1)</script>';
  const cfg = showroomConfig({ parts: ['bumper', evil, 'UPPER', '../x'], paint: evil, accent: 'red', still: 'yes', insetTop: evil, insetBottom: 7 });
  assert.deepEqual([cfg.insetTop, cfg.insetBottom], [0, 0.8]);
  assert.deepEqual(cfg.parts, ['bumper']);
  assert.match(cfg.paint, /^#[0-9a-f]{6}$/i);
  assert.match(cfg.accent, /^#[0-9a-f]{6}$/i);
  assert.equal(cfg.still, false);

  const html = showroomHtml({ parts: [evil, 'snorkel'], paint: evil, accent: evil, still: false });
  assert.ok(!html.includes('alert(1)'));
  assert.equal(html.match(/<script>/g).length, 2);
  assert.ok(!/src=|href=|https?:\/\/(?!www\.w3\.org)/.test(html.replace(/<script>[\s\S]*$/, '')), 'the page loads nothing from the network');

  assert.equal(setPartsScript(['bumper', evil]), 'window.showroom&&window.showroom.setParts(["bumper"]);true;');
  assert.equal(setPaintScript(evil), 'true;');
  assert.equal(setInsetsScript(evil, 0.4126), 'window.showroom&&window.showroom.setInsets(0,0.413);true;');
  assert.equal(setPaintScript('#a3151c'), 'window.showroom&&window.showroom.setPaint("#a3151c");true;');
});

test('the car model is handed to the page in order, and only ever as plain base64', () => {
  const b64 = Buffer.from('glTF-bytes-'.repeat(50)).toString('base64');
  const scripts = modelChunkScripts(b64, 64);
  assert.equal(scripts.length, Math.ceil(b64.length / 64));
  // Every piece says its place and the total, and together they rebuild the file exactly.
  const pieces = scripts.map((js, i) => {
    const m = js.match(/^window\.showroom&&window\.showroom\.modelChunk\((\d+),(\d+),'([A-Za-z0-9+/=]*)'\);true;$/);
    assert.ok(m, js);
    assert.equal(Number(m[1]), i);
    assert.equal(Number(m[2]), scripts.length);
    return m[3];
  });
  assert.equal(pieces.join(''), b64);
  // Anything that is not base64 could break out of the string: nothing is sent.
  assert.deepEqual(modelChunkScripts("QUJD');alert(1);//"), []);
  assert.deepEqual(modelChunkScripts(''), []);
  assert.equal(MODEL_FAILED_SCRIPT, 'window.showroom&&window.showroom.modelFailed();true;');
});

test('the page config only takes a real car slug and a strict yes for the model', () => {
  const ok = showroomConfig({ car: 'toyota-hilux', model: true, parts: [], paint: '#a3151c', accent: '#0a5c33', still: false });
  assert.equal(ok.car, 'toyota-hilux');
  assert.equal(ok.model, true);
  const bad = showroomConfig({ car: '</script><script>x', model: 'yes', parts: [], paint: '#a3151c', accent: '#0a5c33', still: false });
  assert.equal(bad.car, '');
  assert.equal(bad.model, false);
  assert.equal(showroomConfig({ parts: [], paint: '#a3151c', accent: '#0a5c33', still: false }).car, '');
});

test('the bundled Hilux model has what the scene relies on (paint, glass, four wheels) and a credit', () => {
  const glb = readFileSync(new URL('../../../assets/models/toyota-hilux.glb', import.meta.url));
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  const materials = json.materials.map((m) => m.name);
  // Names the scene's MODELS['toyota-hilux'] uses; a re-exported model that renames them loses colour change silently.
  for (const name of ['primary', 'hilux_mb01.7', 'glass', 'glass.001']) assert.ok(materials.includes(name), `missing material ${name}`);
  // Same pattern as the scene's `wheels`: pieces grouped into exactly four wheels.
  const wheels = new Set(json.nodes.map((n) => (n.name ?? '').match(/^(wheel_rf(?:\.?\d{3})?)_wheel_rf\.?\d/)?.[1]).filter(Boolean));
  assert.equal(wheels.size, 4);
  // Phones must be able to read it: only extensions three.js decodes offline.
  for (const ext of json.extensionsRequired ?? []) assert.ok(['EXT_meshopt_compression', 'EXT_texture_webp', 'KHR_mesh_quantization', 'KHR_texture_transform'].includes(ext), ext);
  assert.ok(glb.length < 8 * 1024 * 1024, 'keep the model small enough for a phone');
  // CC BY 4.0: the credit must stay with the file and on screen.
  assert.match(readFileSync(new URL('../../../assets/models/CREDITS.md', import.meta.url), 'utf8'), /BHP3D[\s\S]*CC BY 4\.0/);
  const scene = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  assert.ok(scene.includes(String.raw`wheels: /^(wheel_rf(?:\.?\d{3})?)_wheel_rf\.?\d/,`), 'scene and test use the same wheel pattern');
  assert.match(scene, /'toyota-hilux':\s*\{\s*paint: \['primary', 'hilux_mb01\.7'\]/);
  assert.match(readFileSync(new URL('../showroom/models.ts', import.meta.url), 'utf8'), /CC BY 4\.0[^']*BHP3D/);
});

test('the camera-focus script only ever carries a slot key', () => {
  assert.equal(setFocusScript('roof-rack'), 'window.showroom&&window.showroom.focus("roof-rack");true;');
  assert.equal(setFocusScript('paint'), 'window.showroom&&window.showroom.focus("paint");true;');
  assert.equal(setFocusScript('");alert(1);//'), 'true;');
});

test('every slot has a camera view and a part builder fitted from the measured points', () => {
  const scene = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  const focus = scene.slice(scene.indexOf('const FOCUS = {'), scene.indexOf('};', scene.indexOf('const FOCUS = {')));
  for (const s of car.slots) assert.ok(focus.includes(`'${s.key}':`) || focus.includes(`\n  ${s.key}:`), `no camera view for ${s.key}`);
  assert.ok(focus.includes('paint:'), 'no camera view for colours');
  // Builders take the car's fit points; a part placed by fixed numbers would float on the real model.
  const builders = scene.slice(scene.indexOf('const PART_BUILDERS = {'), scene.indexOf('// ── real part models'));
  const arities = [...builders.matchAll(/^  (?:'[a-z-]+'|[a-z]+): \((\w*)\) =>/gm)].map((m) => m[1]);
  assert.equal(arities.length, car.slots.length - 1, 'one builder per slot except the lift kit');
  assert.ok(arities.every((a) => a === 'f'), 'every builder takes the fit points');
  // The drop-in animation must move a wrapper, never the part's own placement.
  assert.match(scene, /const node = group\(build\(fit\)\);/);
});

/** The JSON chunk of a .glb. */
function glbJson(path) {
  const glb = readFileSync(new URL(path, import.meta.url));
  return JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
}

test('the Hilux file carries every real part model the scene fits, apart from the car', () => {
  const json = glbJson('../../../assets/models/toyota-hilux.glb');
  // The car stays the default scene: the loader shows that one, and the parts only when fitted.
  assert.notEqual(json.scenes[json.scene ?? 0].name, PARTS_SCENE);
  const partsScene = json.scenes.find((sc) => sc.name === PARTS_SCENE);
  assert.ok(partsScene, 'no parts scene: rebuild with scripts/build-showroom-model.mjs');
  const inFile = partsScene.nodes.map((i) => json.nodes[i].name);
  assert.deepEqual([...inFile].sort(), PARTS.map((p) => `part_${p.key}`).sort(), 'file and build script list the same parts');
  // three.js strips dots and colons from node names; the scene matches /^part_([a-z-]+)$/.
  for (const name of inFile) assert.match(name, /^part_[a-z-]+$/);
  // Part materials are prefixed, so none can take the car's paint or glass name.
  const carMaterials = ['primary', 'hilux_mb01.7', 'glass', 'glass.001'];
  for (const name of carMaterials) assert.equal(json.materials.filter((m) => m.name === name).length, 1, `${name} must stay unique`);

  const scene = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  const models = scene.slice(scene.indexOf('const PART_MODELS = {'), scene.indexOf('/** A copy of a part model'));
  const used = [...models.matchAll(/model: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  for (const key of used) assert.ok(inFile.includes(`part_${key}`), `scene fits model ${key}, which the file lacks`);
  // Every slot with a model is a real slot, and keeps a drawn builder for the fallback car.
  const slots = [...models.matchAll(/^  (?:'([a-z-]+)'|([a-z]+)): \[/gm)].map((m) => m[1] ?? m[2]);
  assert.ok(slots.length > 0);
  for (const key of slots) {
    assert.ok(findSlot(car, key), `PART_MODELS has unknown slot ${key}`);
    assert.match(scene, new RegExp(`^  (?:'${key}'|${key}): \\(f\\) =>`, 'm'), `${key} has no drawn fallback`);
  }
  // Licences: every part's maker is credited in CREDITS.md and on screen.
  const credits = readFileSync(new URL('../../../assets/models/CREDITS.md', import.meta.url), 'utf8');
  for (const p of PARTS) assert.ok(credits.includes(`\`part_${p.key}\``) || credits.includes(`\`${p.key}\``), `${p.key} missing from CREDITS.md`);
  const onScreen = readFileSync(new URL('../showroom/models.ts', import.meta.url), 'utf8');
  for (const author of ['BHP3D', 'T-FLEX CAD ST', 'billymodeler', 'UltraPatcher', 'CN Entertainment']) assert.ok(onScreen.includes(author), `${author} not credited on screen`);
});


test('night mode, before/after and the tour reach the page only as booleans and slot keys', () => {
  assert.equal(setViewScript(true, false), 'window.showroom&&window.showroom.setView({"night":true,"stock":false});true;');
  // Anything that is not exactly true is false: a stray string can't switch a mode or become script.
  assert.equal(setViewScript('");alert(1);//', 1), 'window.showroom&&window.showroom.setView({"night":false,"stock":false});true;');
  assert.equal(tourScript(['bumper', '");alert(1);//', 'roll-bar']), 'window.showroom&&window.showroom.tour(["bumper","roll-bar"]);true;');
  assert.equal(tourScript([]), 'window.showroom&&window.showroom.tour([]);true;');
});

test('the page offers the new controls and answers a tap only with a fitted slot', () => {
  const scene = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  assert.match(scene, /window\.showroom = \{[^}]*setView[^}]*tour: startTour/);
  // A tapped piece is walked up to its fitted part; only that part's slot key is posted.
  assert.match(scene, /post\(\{ type: 'pick', key: found\[1\] \}\)/);
  const native = readFileSync(new URL('../showroom/Showroom3D.tsx', import.meta.url), 'utf8');
  assert.match(native, /msg\?\.type === 'pick' && typeof msg\.key === 'string' && SLOT_KEY\.test\(msg\.key\)/);
});

test('the garage keeps its measured frame budget: no point lights, car pieces joined, shadows redrawn only on change', () => {
  const scene = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  // The coloured point lights were ~38% of a frame; the room lights the car through its reflection map.
  assert.ok(!/new PointLight\(/.test(scene), 'a point light is back in the garage');
  assert.match(scene, /mergeByMaterial\(holder, root, keepApart\)/);
  assert.match(scene, /renderer\.shadowMap\.autoUpdate = false;/);
});

test('the snorkel bend turns points rigidly and can be undone exactly', () => {
  const pivot = [-0.2, 1.22, -1.2];
  const p = [-0.6, 1.9, -1.1];
  const q = turnAbout(p, pivot, 0.45, 0.12);
  // Rigid: the distance to the pivot is kept.
  const dist = (a) => Math.hypot(a[0] - pivot[0], a[1] - pivot[1], a[2] - pivot[2]);
  assert.ok(Math.abs(dist(q) - dist(p)) < 1e-9);
  // Leans back (towards the car's rear, −X) as it rises.
  assert.ok(q[0] < p[0]);
  const back = turnBack(q, pivot, 0.45, 0.12);
  back.forEach((v, i) => assert.ok(Math.abs(v - p[i]) < 1e-9));
});

test('a dropped model download is tried again before the drawn car is shown', async () => {
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls < 3) throw new Error(`drop ${calls}`);
    return 'glb';
  };
  assert.equal(await withRetry(flaky, [600, 1500], wait), 'glb');
  assert.equal(calls, 3);
  assert.deepEqual(waits, [600, 1500]);

  // Still failing after every try: the last error comes out (the page then shows the drawn car).
  calls = 0;
  await assert.rejects(withRetry(async () => { calls += 1; throw new Error(`drop ${calls}`); }, [1, 1], wait), /drop 3/);
});

test('a cached model file the phone deleted is downloaded again, not read from memory', async () => {
  // Like expo-asset: once `downloaded`, downloadAsync answers from memory without fetching.
  let fetches = 0;
  let onDisk = true;
  const asset = {
    downloaded: true,
    localUri: 'file:///cache/hilux.glb',
    async downloadAsync() {
      if (this.downloaded) return this;
      fetches += 1;
      onDisk = true;
      this.downloaded = true;
      return this;
    },
  };
  onDisk = false; // the phone cleared its cache
  const read = async () => {
    if (!onDisk) throw new Error('ENOENT');
    return 'glb';
  };
  assert.equal(await readFreshly(asset, read, [1, 1], async () => {}), 'glb');
  assert.equal(fetches, 1);

  // Nothing on the phone at all: an error, so the page shows the drawn car.
  const empty = { downloaded: false, localUri: null, async downloadAsync() { this.downloaded = true; } };
  await assert.rejects(readFreshly(empty, read, [1], async () => {}), /not available/);
});

test('when one way of reading the model fails, the next is tried', async () => {
  const calls = [];
  const out = await firstOf([
    async () => { calls.push('asset'); throw new Error('Unable to download asset'); },
    async () => { calls.push('fetch'); return 'glb'; },
  ]);
  assert.equal(out, 'glb');
  assert.deepEqual(calls, ['asset', 'fetch']);
  // Every way failing: the last error comes out, so the retry and then the drawn car follow.
  await assert.rejects(firstOf([async () => { throw new Error('a'); }, async () => { throw new Error('b'); }]), /b/);
  await assert.rejects(firstOf([]), /no way/);
});

// ── garage light: bright once open, and after night mode ─────────────────────
const FULL = { panels: 1, lines: 1, deck: 1, env: 1, hemi: 1, key: 1, fill: 1, rim: 1 };

test('once the opening is over, every garage light is at full strength', () => {
  // The bug: the last flicker step ended at t = 1, so the opening finished with the
  // bulbs "off" — the car dimmed (key light 2.0 → 0.6) about three seconds in.
  assert.deepEqual(roomLight(1, 0), FULL);
  for (const t of [0.7, 0.8, 0.9, 0.99]) assert.deepEqual(roomLight(t, 0), FULL, `t = ${t}`);
});

test('after the lights catch, the garage only gets brighter until it is open', () => {
  const keys = Object.keys(FULL);
  let prev = roomLight(0.23, 0);
  for (let i = 24; i <= 100; i++) {
    const now = roomLight(i / 100, 0);
    for (const k of keys) assert.ok(now[k] >= prev[k] - 1e-12, `${k} dropped at t = ${i / 100}`);
    prev = now;
  }
});

test('the opening starts dark, and night mode dims the room but keeps the car outlined', () => {
  const dark = roomLight(0, 0);
  assert.ok(dark.key < 0.1 && dark.env < 0.1 && dark.panels < 0.1);
  const night = roomLight(1, 1);
  assert.ok(night.key < 0.25 && night.env < 0.25);
  assert.ok(night.rim > night.key, 'rim light keeps the outline at night');
});

test('switching night mode back to day returns the garage to full light', () => {
  // The scene eases night 1 → 0 and recomputes with t = 1 each frame.
  for (const n of [1, 0.5, 0.1]) assert.ok(roomLight(1, n).key < 1);
  assert.deepEqual(roomLight(1, 0), FULL);
});

// ── camera close-ups: every part has one, and it is a safe place to stand ────
test('every slot zooms to its part, from a spot outside the car, inside the room and under the lights', () => {
  const src = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  const start = src.indexOf('const FOCUS = {');
  const FOCUS = new Function(`return ${src.slice(src.indexOf('{', start), src.indexOf('};', start) + 1)}`)();
  const num = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(src)[1]);
  const START_DISTANCE = num('START_DISTANCE');
  const ROOM_X = num('ROOM_X');
  const ROOM_Z = num('ROOM_Z');
  const ROOM_H = num('ROOM_H');
  // The car's box (measured from the model with its parts): front +x, right +z.
  const CAR = { x: 2.8, y: 2.1, z: 1.0 };
  const aimed = Object.keys(FOCUS).filter((k) => FOCUS[k][3]);
  for (const s of car.slots) if (s.key !== 'lift-kit') assert.ok(aimed.includes(s.key), `${s.key} has no close-up`);
  assert.ok(aimed.includes('wheels'));
  assert.equal(FOCUS.paint[3], undefined, 'paint is the whole-car view');
  for (const key of aimed) {
    const [turn, polar, share, [ax, ay, az]] = FOCUS[key];
    assert.ok(Math.abs(ax) <= CAR.x && ay <= CAR.y + 0.1 && Math.abs(az) <= CAR.z, `${key} aims off the car`);
    const r = START_DISTANCE * share;
    const theta = Math.PI / 2 - turn;
    const cam = { x: ax + r * Math.sin(polar) * Math.sin(theta), y: ay + r * Math.cos(polar), z: az + r * Math.sin(polar) * Math.cos(theta) };
    assert.ok(Math.abs(cam.x) < ROOM_X - 0.3 && Math.abs(cam.z) < ROOM_Z - 0.3, `${key}: camera through a wall`);
    assert.ok(cam.y < ROOM_H - 0.8 && cam.y > 0.2, `${key}: camera in the ceiling lights or the floor`);
    const inside = Math.abs(cam.x) < CAR.x && Math.abs(cam.z) < CAR.z && cam.y < CAR.y;
    assert.ok(!inside, `${key}: camera inside the car`);
    assert.ok(r < START_DISTANCE * 0.6, `${key}: not a close-up`);
  }
});
