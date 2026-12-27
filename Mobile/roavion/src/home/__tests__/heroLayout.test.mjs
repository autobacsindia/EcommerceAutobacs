import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heroCopyHeight, heroLayout, HERO_DOTS_H, HERO_MAX_W } from '../heroLayout.ts';
import { OS_TEXT_CAP } from '../../settings/textFit.ts';

test('the banner words always clear the dots, on every width and at the biggest text', () => {
  for (let width = 300; width <= 1280; width += 1) {
    const l = heroLayout(width);
    const free = l.h - HERO_DOTS_H - heroCopyHeight(l, OS_TEXT_CAP);
    assert.ok(free >= 8, `${width}: ${free}`);
  }
});

test('the banner fills a phone, and stops growing on a tablet', () => {
  assert.equal(heroLayout(360).w, 328);
  assert.equal(heroLayout(412).w, 380);
  assert.equal(heroLayout(1280).w, HERO_MAX_W);
  assert.ok(heroLayout(412).title > heroLayout(320).title);
});
