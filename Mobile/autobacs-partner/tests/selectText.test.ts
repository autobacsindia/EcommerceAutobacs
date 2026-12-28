import test from 'node:test';
import assert from 'node:assert/strict';
import { canSelect, isTapArea } from '../src/ui/selectRule.ts';

const plain = { insideTap: false, hasOwnPress: false };

test('ordinary text can be held and copied', () => {
  assert.equal(canSelect(plain), true);
});

test('text you tap keeps its tap: buttons, rows, links and long-press menus', () => {
  assert.equal(canSelect({ ...plain, insideTap: true }), false);
  assert.equal(canSelect({ ...plain, hasOwnPress: true }), false);
});

test('text cut off with … is left alone', () => {
  assert.equal(canSelect({ ...plain, numberOfLines: 2 }), false);
});

test('what the screen asks for wins, so a secret stays uncopyable', () => {
  assert.equal(canSelect({ ...plain, asked: false }), false);
  assert.equal(canSelect({ insideTap: true, hasOwnPress: false, numberOfLines: 1, asked: true }), true);
});

test('a card with nothing to open does not block copying', () => {
  assert.equal(isTapArea({}), false);
  assert.equal(isTapArea({ onPress: undefined }), false);
  assert.equal(isTapArea({ onPress: () => {}, disabled: true }), false);
  assert.equal(isTapArea({ onPress: () => {} }), true);
  assert.equal(isTapArea({ onLongPress: () => {} }), true);
});
