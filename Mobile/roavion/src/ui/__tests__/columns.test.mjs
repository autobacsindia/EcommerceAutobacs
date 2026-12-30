import test from 'node:test';
import assert from 'node:assert/strict';
import { columnsFor } from '../columns.ts';

const DEPT = { min: 3, ideal: 130, gap: 12, pad: 16 };
const REEL = { min: 2, ideal: 170, gap: 12, pad: 16 };

test('phones keep the same columns as before', () => {
  for (const w of [280, 320, 360, 393, 412, 430]) {
    assert.equal(columnsFor(w, DEPT).cols, 3, `departments at ${w}`);
    assert.equal(columnsFor(w, REEL).cols, 2, `reels at ${w}`);
  }
});

test('wide screens get more columns, not giant tiles', () => {
  for (const w of [600, 768, 800, 884, 1024, 1280]) {
    assert.ok(columnsFor(w, DEPT).tile < 180, `departments at ${w}`);
    assert.ok(columnsFor(w, REEL).tile < 220, `reels at ${w}`);
  }
});

test('a row never runs past the screen', () => {
  for (let w = 240; w <= 1400; w += 1) {
    for (const o of [DEPT, REEL]) {
      const { cols, tile } = columnsFor(w, o);
      assert.ok(tile * cols + o.gap * (cols - 1) + o.pad * 2 <= w, `${w}`);
    }
  }
});
