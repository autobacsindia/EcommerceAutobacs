// My vehicles (several saved cars, one current) and the wheel looks in the 3D garage.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  activeVehicle, addVehicle, cleanVehicle, MAX_VEHICLES, NO_VEHICLES, parseVehicles, removeVehicle, selectVehicle, serializeVehicles,
  vehicleKey, vehicleName,
} from '../vehicles.ts';
import {
  cleanWheels, finishHex, isStockWheels, pickDesign, setWheelField, STOCK_WHEELS, TYRE_TYPES, WHEEL_DESIGNS, WHEEL_FINISHES, WHEEL_SIZES,
  wheelSummary,
} from '../wheels.ts';
import {
  defaultLook, displacedBy, emptyBuild, fitPart, fittedSlotKeys as onCar, parseBuild, planCart as plan, removePart, removeSlot, serializeBuild, setLook,
  setVariant, setWheels,
} from '../build.ts';
import { DEFAULT_SHOWROOM_CAR as car, MORE_MODELS_NOTE, PART_FINISHES, showroomCarFor } from '../slots.ts';
import { cleanLooks, setLooksScript, setWheelsScript, showroomConfig } from '../showroom/showroomHtml.ts';

const thar = { make: 'Mahindra', model: 'Thar' };
const hilux = { make: 'Toyota', model: 'Hilux' };
const defender = { make: 'Land Rover', model: 'Defender' };

// ── my vehicles ─────────────────────────────────────────────────────────────

test('the first vehicle saved becomes the current one', () => {
  const s = addVehicle(NO_VEHICLES, thar);
  assert.deepEqual(activeVehicle(s), thar);
  assert.equal(s.list.length, 1);
});

test('saving another vehicle keeps the first and switches to the new one', () => {
  const s = addVehicle(addVehicle(NO_VEHICLES, thar), hilux);
  assert.deepEqual(s.list, [hilux, thar]);
  assert.deepEqual(activeVehicle(s), hilux);
});

test('saving a vehicle already in the list (any spelling case) switches to it, no duplicate', () => {
  let s = addVehicle(addVehicle(NO_VEHICLES, thar), hilux);
  s = addVehicle(s, { make: 'mahindra', model: 'THAR ' });
  assert.equal(s.list.length, 2);
  assert.equal(s.active, vehicleKey(thar));
});

test('switching to a saved vehicle keeps the list as it is; an unknown one changes nothing', () => {
  const s = addVehicle(addVehicle(NO_VEHICLES, thar), hilux);
  const t = selectVehicle(s, vehicleKey(thar));
  assert.deepEqual(activeVehicle(t), thar);
  assert.deepEqual(t.list, s.list);
  assert.equal(selectVehicle(s, 'bmw|x5'), s);
});

test('removing the current vehicle hands over to the newest one left; removing the last leaves none', () => {
  let s = addVehicle(addVehicle(addVehicle(NO_VEHICLES, thar), defender), hilux);
  s = removeVehicle(s, vehicleKey(hilux));
  assert.deepEqual(activeVehicle(s), defender);
  s = removeVehicle(removeVehicle(s, vehicleKey(defender)), vehicleKey(thar));
  assert.equal(activeVehicle(s), null);
  assert.equal(s.active, null);
});

test('removing another vehicle keeps the current one', () => {
  const s = removeVehicle(addVehicle(addVehicle(NO_VEHICLES, thar), hilux), vehicleKey(thar));
  assert.deepEqual(activeVehicle(s), hilux);
});

test('the list is capped; the oldest goes, never the one just saved', () => {
  let s = NO_VEHICLES;
  for (let i = 0; i < MAX_VEHICLES + 3; i += 1) s = addVehicle(s, { make: 'Make', model: `M${i}` });
  assert.equal(s.list.length, MAX_VEHICLES);
  assert.equal(activeVehicle(s).model, `M${MAX_VEHICLES + 2}`);
  assert.ok(!s.list.some((v) => v.model === 'M0'));
});

test('a vehicle without a make is not a vehicle', () => {
  assert.equal(cleanVehicle({ model: 'Thar' }), null);
  assert.equal(cleanVehicle({ make: '  ' }), null);
  assert.equal(cleanVehicle('Thar'), null);
  assert.deepEqual(cleanVehicle({ make: ' BMW ', model: '' }), { make: 'BMW' });
  assert.equal(addVehicle(NO_VEHICLES, { make: '' }), NO_VEHICLES);
  assert.equal(vehicleName({ make: 'BMW' }), 'BMW');
  assert.equal(vehicleName(thar), 'Mahindra Thar');
});

test('the saved list comes back exactly, current vehicle included', () => {
  const s = selectVehicle(addVehicle(addVehicle(addVehicle(NO_VEHICLES, thar), defender), hilux), vehicleKey(defender));
  assert.deepEqual(parseVehicles(serializeVehicles(s)), s);
});

test('the one vehicle an older app version saved is carried into the list', () => {
  const s = parseVehicles(null, JSON.stringify(thar));
  assert.deepEqual(activeVehicle(s), thar);
  // The new list wins once it exists.
  const saved = serializeVehicles(addVehicle(NO_VEHICLES, hilux));
  assert.deepEqual(activeVehicle(parseVehicles(saved, JSON.stringify(thar))), hilux);
});

test('a corrupt saved list never crashes: bad entries are dropped one by one', () => {
  assert.deepEqual(parseVehicles('{not json'), NO_VEHICLES);
  assert.deepEqual(parseVehicles('null', '{bad'), NO_VEHICLES);
  const s = parseVehicles(JSON.stringify({ list: [thar, 7, { model: 'x' }, null, hilux], active: 'nope|nope' }));
  assert.deepEqual(s.list, [thar, hilux]);
  // An unknown "active" falls back to the newest saved one.
  assert.deepEqual(activeVehicle(s), thar);
});

test('a saved Hilux Revo or Travo opens the Hilux 3D garage; other cars do not', () => {
  assert.equal(showroomCarFor('Toyota', 'Hilux')?.slug, 'toyota-hilux');
  assert.equal(showroomCarFor('toyota', 'Hilux Revo')?.slug, 'toyota-hilux');
  assert.equal(showroomCarFor('Toyota', 'Hilux Travo')?.slug, 'toyota-hilux');
  assert.equal(showroomCarFor('Toyota', 'Hiluxe'), null);
  assert.equal(showroomCarFor('Mahindra', 'Thar'), null);
  assert.equal(showroomCarFor('Toyota', undefined), null);
});

// ── wheels ─────────────────────────────────────────────────────────────────

test('every wheel part has several versions, with unique keys', () => {
  for (const list of [WHEEL_DESIGNS, WHEEL_FINISHES, WHEEL_SIZES, TYRE_TYPES]) {
    assert.ok(list.length >= 3);
    assert.equal(new Set(list.map((c) => c.key)).size, list.length);
    for (const c of list) assert.ok(c.label && c.note);
  }
});

test('the scene knows every wheel version the app offers', () => {
  const src = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
  const block = (name) => src.slice(src.indexOf(`const ${name} =`), src.indexOf('\n', src.indexOf(`const ${name} =`) + 40) + 400);
  for (const d of WHEEL_DESIGNS.filter((x) => x.key !== 'stock')) assert.ok(block('WHEEL_DESIGNS').includes(`'${d.key}'`), d.key);
  for (const t of TYRE_TYPES) assert.ok(block('TYRE_TYPES').includes(`'${t.key}'`), t.key);
  for (const sz of WHEEL_SIZES) assert.ok(block('WHEEL_SIZES').includes(String(sz.key)), sz.key);
  for (const f of WHEEL_FINISHES) assert.match(block('WHEEL_FINISHES'), new RegExp(`\\b${f.key}: \\{`), f.key);
});

test('wheel setups are checked field by field', () => {
  assert.deepEqual(cleanWheels(null), STOCK_WHEELS);
  assert.deepEqual(cleanWheels({ design: 'mesh', finish: 'gold', size: 22, tyre: 'mud' }), { ...STOCK_WHEELS, design: 'mesh', tyre: 'mud' });
  assert.deepEqual(cleanWheels({ design: '<script>', size: '18' }), STOCK_WHEELS);
});

test('changing one field keeps the rest; an unknown version changes nothing', () => {
  const w = { design: 'beadlock', finish: 'black', size: 17, tyre: 'mud' };
  assert.deepEqual(setWheelField(w, 'size', 20), { ...w, size: 20 });
  assert.equal(setWheelField(w, 'size', 21), w);
  assert.equal(setWheelField(w, 'finish', 'gold'), w);
});

test('picking a design on stock wheels starts from a finish and size that suit it', () => {
  assert.deepEqual(pickDesign(STOCK_WHEELS, 'beadlock'), { ...STOCK_WHEELS, design: 'beadlock', finish: 'black', size: 17 });
  assert.equal(pickDesign(STOCK_WHEELS, 'mesh').size, 20);
  // On custom wheels only the design changes.
  const w = { design: 'beadlock', finish: 'bronze', size: 18, tyre: 'road' };
  assert.deepEqual(pickDesign(w, 'mesh'), { ...w, design: 'mesh' });
  assert.ok(isStockWheels(pickDesign(w, 'stock')));
  assert.equal(pickDesign(w, 'nope'), w);
});

test('the wheel summary reads in plain words', () => {
  assert.equal(wheelSummary(STOCK_WHEELS), 'Stock wheels');
  assert.equal(wheelSummary({ design: 'beadlock', finish: 'black', size: 17, tyre: 'mud' }), 'Beadlock · Matte black · 17" · Mud-terrain');
  assert.match(finishHex({ ...STOCK_WHEELS, finish: 'bronze' }), /^#[0-9a-f]{6}$/);
});

test('a build saves its wheel look and reads it back; old builds get stock wheels', () => {
  const w = { design: 'six-spoke', finish: 'gunmetal', size: 18, tyre: 'all-terrain' };
  const b = setWheels(emptyBuild(car), w);
  assert.deepEqual(parseBuild(car, serializeBuild(b)).wheels, w);
  assert.deepEqual(parseBuild(car, JSON.stringify({ paint: 'red', parts: {} })).wheels, STOCK_WHEELS);
  assert.deepEqual(parseBuild(car, JSON.stringify({ wheels: { design: 'x' } })).wheels, STOCK_WHEELS);
});

test('only known wheel versions reach the 3D page', () => {
  const cfg = showroomConfig({ car: 'toyota-hilux', model: true, parts: [], paint: '#a3151c', accent: '#0a5c33', still: false, wheels: { design: 'mesh', finish: '</script>', size: 20, tyre: 'road' } });
  assert.deepEqual(cfg.wheels, { design: 'mesh', finish: STOCK_WHEELS.finish, size: 20, tyre: 'road' });
  const js = setWheelsScript({ design: 'beadlock', finish: 'black', size: 17, tyre: 'mud', extra: '<b>' });
  assert.equal(js, 'window.showroom&&window.showroom.setWheels({"design":"beadlock","finish":"black","size":17,"tyre":"mud"});true;');
});

// ── Hilux part versions, finishes and variants ──────────────────────────────

const sceneSrc = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');
const prod = (id) => ({ productId: id, slug: `p-${id}`, name: `Part ${id}`, image: '', needsOption: false });

test('every Hilux part comes in at least two versions, each drawn by the scene', () => {
  const versionsBlock = sceneSrc.slice(sceneSrc.indexOf('const PART_VERSIONS = {'), sceneSrc.indexOf('function applyFinish'));
  for (const slot of car.slots) {
    assert.ok(slot.versions.length >= 2, `${slot.key} has one version`);
    assert.equal(new Set(slot.versions.map((v) => v.key)).size, slot.versions.length);
    for (const f of slot.finishes) assert.ok(PART_FINISHES.some((x) => x.key === f), `${slot.key}: unknown finish ${f}`);
    // The first version is the part's own builder/model; the lift kit's are heights in the scene.
    if (slot.key === 'lift-kit') {
      for (const v of slot.versions) assert.ok(sceneSrc.includes(`'${v.key}':`), `lift ${v.key}`);
      continue;
    }
    const line = versionsBlock.split('\n').find((l) => l.trim().startsWith(`${slot.key}:`) || l.trim().startsWith(`'${slot.key}':`));
    assert.ok(line, `${slot.key} missing from PART_VERSIONS`);
    for (const v of slot.versions.slice(1)) assert.ok(line.includes(`'${v.key}':`) || line.includes(` ${v.key}:`), `${slot.key}/${v.key} not drawn`);
  }
});

test('the Hilux has one 3D body for now: no Revo/Travo switch, and old saved variants are ignored', () => {
  assert.deepEqual(car.variants, []);
  const b = emptyBuild(car);
  assert.equal(b.variant, '');
  assert.equal(setVariant(car, b, 'travo'), b);
  // A build saved while the switch existed still opens, without the variant.
  const saved = JSON.stringify({ ...JSON.parse(serializeBuild(b)), variant: 'travo' });
  assert.equal(parseBuild(car, saved).variant, '');
  assert.ok(MORE_MODELS_NOTE.length > 0);
});

test('a car with two or more variants remembers which one was picked', () => {
  const two = { ...car, variants: [{ key: 'revo', label: 'Revo', note: '' }, { key: 'travo', label: 'Travo', note: '' }] };
  const b = emptyBuild(two);
  assert.equal(b.variant, 'revo');
  assert.equal(setVariant(two, b, 'travo').variant, 'travo');
  assert.equal(setVariant(two, b, 'vigo'), b);
  assert.equal(parseBuild(two, serializeBuild(setVariant(two, b, 'travo'))).variant, 'travo');
});

test('a version can go on the car with no product, and never reaches the cart', () => {
  const b = setLook(car, emptyBuild(car), 'bumper', { version: 'winch-bumper' });
  assert.deepEqual(b.looks.bumper, { version: 'winch-bumper', finish: 'black' });
  assert.deepEqual(onCar(car, b), ['bumper']);
  assert.deepEqual(plan(car, b, []).add, []);
});

test('versions and finishes a part does not come in change nothing', () => {
  const b = emptyBuild(car);
  assert.equal(setLook(car, b, 'bumper', { version: 'hoop' }), b);
  assert.equal(setLook(car, b, 'bumper', { finish: 'body' }), b);
  assert.equal(setLook(car, b, 'winch', { finish: 'black' }), b);
  assert.equal(setLook(car, b, 'nope', { version: 'x' }), b);
  assert.deepEqual(setLook(car, b, 'canopy', { finish: 'black' }).looks.canopy, { version: 'hardtop', finish: 'black' });
});

test('picking a product keeps the chosen version; without one it gets the first', () => {
  let b = setLook(car, emptyBuild(car), 'side-step', { version: 'slider', finish: 'silver' });
  b = fitPart(car, b, 'side-step', prod('s1'));
  assert.deepEqual(b.looks['side-step'], { version: 'slider', finish: 'silver' });
  b = fitPart(car, b, 'snorkel', prod('k1'));
  assert.deepEqual(b.looks.snorkel, defaultLook(car, 'snorkel'));
});

test('a version that cannot sit beside another takes it off, product and all', () => {
  let b = fitPart(car, emptyBuild(car), 'roll-bar', prod('r1'));
  assert.deepEqual(displacedBy(car, b, 'canopy'), ['roll-bar']);
  b = setLook(car, b, 'canopy', { version: 'sport-lid' });
  assert.ok(!('roll-bar' in b.parts) && !('roll-bar' in b.looks));
  assert.deepEqual(onCar(car, b), ['canopy']);
});

test('unpicking the product leaves the part on as a look; taking it off removes both', () => {
  let b = fitPart(car, emptyBuild(car), 'bumper', prod('b1'));
  b = removePart(b, 'bumper');
  assert.deepEqual(onCar(car, b), ['bumper']);
  assert.ok(!('bumper' in b.parts));
  b = removeSlot(b, 'bumper');
  assert.deepEqual(onCar(car, b), []);
});

test('saved looks come back, and bad ones are dropped one by one', () => {
  const b = setLook(car, setLook(car, emptyBuild(car), 'roof-rack', { version: 'basket', finish: 'silver' }), 'lift-kit', { version: '2-inch' });
  assert.deepEqual(parseBuild(car, serializeBuild(b)).looks, b.looks);
  const bad = JSON.stringify({ looks: { bumper: { version: 'hoop' }, 'roof-rack': 'x', canopy: { version: 'hardtop', finish: 'gold' }, nope: { version: 'a' }, snorkel: { version: 'pre-cleaner', finish: 'black' } } });
  assert.deepEqual(parseBuild(car, bad).looks, { snorkel: { version: 'pre-cleaner', finish: 'black' } });
});

test('only plain words reach the 3D page as part looks', () => {
  assert.deepEqual(cleanLooks({ bumper: { version: 'bull-bar', finish: '</script>' }, 'x y': { version: 'a' }, snorkel: 7 }), { bumper: { version: 'bull-bar', finish: '' } });
  assert.equal(setLooksScript({ bumper: { version: 'nudge-bar', finish: 'black' } }), 'window.showroom&&window.showroom.setLooks({"bumper":{"version":"nudge-bar","finish":"black"}});true;');
});
