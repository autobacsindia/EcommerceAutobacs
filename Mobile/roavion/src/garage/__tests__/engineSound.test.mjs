// The Hilux in the 3D garage: it starts up when the garage opens, idles until
// the customer leaves, and no sound survives leaving the screen.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngineController, ENGINE_VOLUME, shouldRun } from '../engineSound.ts';

const IDLE_AFTER = 2000;

function rig() {
  const made = [];
  const player = (kind) => () => {
    const p = { kind, loop: false, volume: 1, playing: false, removed: false, plays: 0,
      play() { if (this.removed) throw new Error('used after remove'); this.playing = true; this.plays += 1; },
      pause() { this.playing = false; },
      remove() { this.playing = false; this.removed = true; } };
    made.push(p);
    return p;
  };
  // Manual clock: run() fires every pending timer, as if the time had passed.
  let pending = new Map();
  let id = 0;
  const timers = {
    set: (fn) => { pending.set(++id, fn); return id; },
    clear: (h) => { pending.delete(h); },
  };
  const run = () => { const fns = [...pending.values()]; pending = new Map(); fns.forEach((f) => f()); };
  const sounding = (kind) => made.filter((p) => p.playing && (!kind || p.kind === kind)).length;
  const of = (kind) => made.filter((p) => p.kind === kind);
  return { made, sounds: { start: player('start'), idle: player('idle') }, timers, run, sounding, of,
    pendingTimers: () => pending.size };
}

const OPEN = { open: true, foreground: true, muted: false };
const make = (r, initial = OPEN) => createEngineController(r.sounds, initial, IDLE_AFTER, r.timers);

test('the rule: open, in the foreground and unmuted', () => {
  assert.equal(shouldRun(OPEN), true);
  assert.equal(shouldRun({ ...OPEN, open: false }), false);
  assert.equal(shouldRun({ ...OPEN, foreground: false }), false);
  assert.equal(shouldRun({ ...OPEN, muted: true }), false);
});

test('opening the garage plays the start-up, then the idle loop takes over', () => {
  const r = rig();
  const engine = make(r);
  assert.equal(engine.phase, 'starting');
  assert.equal(r.sounding('start'), 1);
  assert.equal(r.of('start')[0].loop, false);
  assert.equal(r.of('idle').length, 0, 'idle not loaded during the start-up');
  r.run();
  assert.equal(engine.phase, 'idling');
  const [idle] = r.of('idle');
  assert.equal(idle.loop, true);
  assert.equal(idle.volume, ENGINE_VOLUME);
  assert.equal(idle.playing, true);
});

test('the idle keeps going until the garage is closed', () => {
  const r = rig();
  const engine = make(r);
  r.run();
  engine.update({ foreground: true });
  engine.update({ open: true });
  assert.equal(engine.phase, 'idling');
  assert.equal(r.of('start').length, 1, 'never cranks twice in one visit');
  assert.equal(r.of('idle').length, 1);
  assert.equal(r.of('idle')[0].plays, 1);
});

test('nothing loads until the garage has opened', () => {
  const r = rig();
  const engine = make(r, { ...OPEN, open: false });
  assert.equal(r.made.length, 0);
  engine.update({ open: true });
  assert.equal(engine.phase, 'starting');
});

test('closing the screen stops and unloads everything (unmount)', () => {
  const r = rig();
  const engine = make(r);
  r.run();
  engine.dispose();
  assert.equal(r.sounding(), 0);
  assert.ok(r.made.every((p) => p.removed));
  // Late events after unmount never revive it.
  engine.update({ foreground: true, muted: false, open: true });
  r.run();
  assert.equal(r.sounding(), 0);
  assert.equal(r.made.length, 2);
});

test('closing during the start-up never lets the idle start afterwards', () => {
  const r = rig();
  const engine = make(r);
  engine.dispose();
  assert.equal(r.pendingTimers(), 0);
  r.run();
  assert.equal(r.of('idle').length, 0);
  assert.equal(r.sounding(), 0);
});

test('navigating away unloads; coming back starts the engine again', () => {
  const r = rig();
  const engine = make(r);
  r.run();
  engine.update({ open: false });
  assert.equal(engine.phase, 'off');
  assert.ok(r.made.every((p) => p.removed));
  engine.update({ open: true });
  assert.equal(engine.phase, 'starting');
  assert.equal(r.of('start').length, 2);
});

test('background pauses; coming back resumes the same idle, no second start-up', () => {
  const r = rig();
  const engine = make(r);
  r.run();
  engine.update({ foreground: false });
  assert.equal(engine.phase, 'paused');
  assert.equal(r.sounding(), 0);
  assert.equal(r.of('idle')[0].removed, false);
  engine.update({ foreground: true });
  assert.equal(engine.phase, 'idling');
  assert.equal(r.of('idle').length, 1);
  assert.equal(r.of('start').length, 1);
});

test('background during the start-up cuts it; coming back goes straight to idle', () => {
  const r = rig();
  const engine = make(r);
  engine.update({ foreground: false });
  assert.equal(r.sounding(), 0);
  assert.equal(r.of('start')[0].removed, true);
  assert.equal(r.pendingTimers(), 0, 'the idle hand-off was cancelled');
  engine.update({ foreground: true });
  assert.equal(engine.phase, 'idling');
  assert.equal(r.of('start').length, 1);
});

test('mute silences at once and unmute brings the idle back', () => {
  const r = rig();
  const engine = make(r);
  r.run();
  engine.update({ muted: true });
  assert.equal(r.sounding(), 0);
  engine.update({ muted: false });
  assert.equal(engine.phase, 'idling');
  assert.equal(r.of('start').length, 1);
});

test('muted from the start (remembered) loads nothing; unmuting starts the engine', () => {
  const r = rig();
  const engine = make(r, { ...OPEN, muted: true });
  assert.equal(r.made.length, 0);
  engine.update({ muted: false });
  assert.equal(engine.phase, 'starting');
});

test('a missing start-up falls back to just the idle', () => {
  const r = rig();
  const engine = createEngineController(
    { start: () => { throw new Error('no file'); }, idle: r.sounds.idle }, OPEN, IDLE_AFTER, r.timers);
  assert.equal(engine.phase, 'idling');
  assert.equal(r.sounding('idle'), 1);
});

test('a device that cannot play audio leaves the garage working, silently', () => {
  const fail = () => { throw new Error('no audio'); };
  const r = rig();
  const engine = createEngineController({ start: fail, idle: fail }, OPEN, IDLE_AFTER, r.timers);
  assert.equal(engine.phase, 'off');
  engine.update({ muted: true });
  engine.update({ muted: false });
  engine.dispose();
});
