// The 3D garage's first frame must already show the customer's build.
//
// Bug (2026-11-30): the garage opened with stock wheels even when the saved
// build had other wheels; any later change made them appear. showCar() called
// applyWheels() one line before `carShown = true`, and applyWheels() returns
// early while the car is not shown, so the saved wheels were never put on. The
// app's re-send after "ready" did not help: setWheels() skips a setup it
// already holds.
//
// The scene is a browser script (three.js, WebGL), so this checks its source:
// inside showCar(), every step that does nothing until the car is shown must
// run AFTER the car is marked as shown. That covers wheels and any sibling
// (parts, looks, lift, stock view) that gains the same guard later.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../showroom/scene.src.js', import.meta.url), 'utf8');

/** Comments out, so a function named in a comment is not taken for a call. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/** The body of `function name(...) { ... }`, matched by brace depth, comments removed. */
function functionBody(name) {
  const start = src.search(new RegExp(`function ${name}\\s*\\(`));
  assert.ok(start >= 0, `scene.src.js has no function ${name}`);
  const open = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}' && (depth -= 1) === 0) return code(src.slice(open + 1, i));
  }
  throw new Error(`unbalanced braces in ${name}`);
}

/**
 * Functions that hold back (return early, or only remember) while no car is on
 * stage. Only leaf functions: start() wraps the whole scene and is not one.
 */
const guarded = [...new Set([...src.matchAll(/function (\w+)\s*\(/g)].map((m) => m[1]))].filter((name) => {
  const body = functionBody(name);
  return /if \(!carShown\)/.test(body) && !/\bfunction\b/.test(body);
});

test('the scene has car-shown guards to check (the test is looking at the right code)', () => {
  assert.ok(guarded.includes('applyWheels'), `found guarded functions: ${guarded.join(', ')}`);
  assert.ok(guarded.includes('setParts'), `found guarded functions: ${guarded.join(', ')}`);
});

test('showCar marks the car shown before applying anything that waits for it', () => {
  const body = functionBody('showCar');
  const shownAt = body.indexOf('carShown = true');
  assert.ok(shownAt >= 0, 'showCar must mark the car as shown');
  for (const name of guarded) {
    for (const call of body.matchAll(new RegExp(`\\b${name}\\(`, 'g'))) {
      assert.ok(
        call.index > shownAt,
        `showCar calls ${name}() before \`carShown = true\`, so on first load it does nothing (the car opens without the saved build)`,
      );
    }
  }
});

test('showCar applies the saved wheels, parts and paint (nothing waits for the next change)', () => {
  const body = functionBody('showCar');
  assert.match(body, /\bapplyWheels\(\)/, 'saved wheels must go on when the car arrives');
  assert.match(body, /\bsetParts\(/, 'saved parts (and their looks) must go on when the car arrives');
  assert.match(body, /paint\.color\.set\(currentPaint\)/, 'the saved colour must go on when the car arrives');
});
