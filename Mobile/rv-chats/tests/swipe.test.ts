/** Swipe-to-reply distances and tap-a-quote → jump to the original (reply itself: tests/quoteSeen.test.ts). */
import { buildRows, rowIndexOf } from '../src/lib/rows';
import { MAX_TRAVEL, REPLY_THRESHOLD, swipeTravel } from '../src/lib/swipe';
import { msg } from './fixtures';

test('swipe distances: follow the finger, resist past the threshold, never leftwards', () => {
  expect(swipeTravel(-40)).toBe(0);
  expect(swipeTravel(30)).toBe(30);
  expect(swipeTravel(REPLY_THRESHOLD)).toBe(REPLY_THRESHOLD);
  expect(swipeTravel(REPLY_THRESHOLD + 40)).toBe(REPLY_THRESHOLD + 10);
  expect(swipeTravel(1000)).toBe(MAX_TRAVEL);
});

test('tap-a-quote finds the original row when it is loaded, and -1 when it is not', () => {
  const a = msg({ seq: 1 });
  const b = msg({ seq: 2 });
  const rows = buildRows([a, b], false);
  expect(rowIndexOf(rows, a.id)).toBeGreaterThan(rowIndexOf(rows, b.id)); // inverted: older is further down
  expect(rowIndexOf(rows, 'not-loaded')).toBe(-1);
});
