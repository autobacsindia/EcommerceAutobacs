import { canSelect, isTapArea } from '../src/ui/selectRule';

const plain = { insideTap: false, hasOwnPress: false };

test('ordinary text can be held and copied', () => {
  expect(canSelect(plain)).toBe(true);
});

test('text you tap keeps its tap: buttons, rows, links and long-press menus', () => {
  expect(canSelect({ ...plain, insideTap: true })).toBe(false);
  expect(canSelect({ ...plain, hasOwnPress: true })).toBe(false);
});

test('text cut off with … is left alone', () => {
  expect(canSelect({ ...plain, numberOfLines: 2 })).toBe(false);
});

test('what the screen asks for wins, so a secret stays uncopyable', () => {
  expect(canSelect({ ...plain, asked: false })).toBe(false);
  expect(canSelect({ insideTap: true, hasOwnPress: false, numberOfLines: 1, asked: true })).toBe(true);
});

test('a card with nothing to open does not block copying', () => {
  expect(isTapArea({})).toBe(false);
  expect(isTapArea({ onPress: undefined })).toBe(false);
  expect(isTapArea({ onPress: () => {}, disabled: true })).toBe(false);
  expect(isTapArea({ onPress: () => {} })).toBe(true);
  expect(isTapArea({ onLongPress: () => {} })).toBe(true);
});
