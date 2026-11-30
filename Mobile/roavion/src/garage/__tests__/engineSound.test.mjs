// The Hilux idle in the 3D garage: it plays only while the garage is open,
// in the foreground and unmuted, and no sound survives leaving the screen.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngineController, ENGINE_VOLUME, shouldRun } from '../engineSound.ts';

function fakePlayers() {
  const made = [];
  const create = () => {
    const p = { loop: false, volume: 1, playing: false, removed: false, plays: 0,
      play() { if (this.removed) throw new Error('used after remove'); this.playing = true; this.plays += 1; },
      pause() { this.playing = false; },
      remove() { this.playing = false; this.removed = true; } };
    made.push(p);
    return p;
  };
  return { made, create, sounding: () => made.filter((p) => p.playing).length };
}

const OPEN = { open: true, foreground: true, muted: false };

test('the rule: open, in the foreground and unmuted', () => {
  assert.equal(shouldRun(OPEN), true);
  assert.equal(shouldRun({ ...OPEN, open: false }), false);
  assert.equal(shouldRun({ ...OPEN, foreground: false }), false);
  assert.equal(shouldRun({ ...OPEN, muted: true }), false);
});

test('opening the garage starts a quiet, looping idle', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  assert.equal(engine.running, true);
  assert.equal(f.made.length, 1);
  assert.equal(f.made[0].loop, true);
  assert.equal(f.made[0].volume, ENGINE_VOLUME);
  assert.equal(f.sounding(), 1);
});

test('nothing loads until the garage has opened', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, { ...OPEN, open: false });
  assert.equal(f.made.length, 0);
  engine.update({ open: true });
  assert.equal(f.sounding(), 1);
});

test('closing the screen stops and unloads the sound (unmount)', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  engine.dispose();
  assert.equal(f.sounding(), 0);
  assert.equal(f.made[0].removed, true);
  // Late events after unmount (an AppState change, a mute toggle) never revive it.
  engine.update({ foreground: true, muted: false, open: true });
  assert.equal(f.sounding(), 0);
  assert.equal(f.made.length, 1);
});

test('navigating away unloads; coming back loads a fresh player', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  engine.update({ open: false });
  assert.equal(f.made[0].removed, true);
  assert.equal(f.sounding(), 0);
  engine.update({ open: true });
  assert.equal(f.made.length, 2);
  assert.equal(f.sounding(), 1);
});

test('going to the background pauses; coming back resumes the same player', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  engine.update({ foreground: false });
  assert.equal(f.sounding(), 0);
  assert.equal(f.made[0].removed, false);
  engine.update({ foreground: true });
  assert.equal(f.sounding(), 1);
  assert.equal(f.made.length, 1);
});

test('mute silences at once and unmute brings it back', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  engine.update({ muted: true });
  assert.equal(f.sounding(), 0);
  engine.update({ muted: false });
  assert.equal(f.sounding(), 1);
});

test('muted from the start (remembered) never loads the sound', () => {
  const f = fakePlayers();
  createEngineController(f.create, { ...OPEN, muted: true });
  assert.equal(f.made.length, 0);
});

test('repeated updates never stack a second engine', () => {
  const f = fakePlayers();
  const engine = createEngineController(f.create, OPEN);
  engine.update({ open: true });
  engine.update({ foreground: true });
  assert.equal(f.made.length, 1);
  assert.equal(f.made[0].plays, 1);
});

test('a device that cannot play audio leaves the garage working, silently', () => {
  const engine = createEngineController(() => { throw new Error('no audio'); }, OPEN);
  assert.equal(engine.running, false);
  engine.update({ muted: true });
  engine.dispose();
});
