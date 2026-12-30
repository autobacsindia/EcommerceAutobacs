/** The line under the RV Chat title: a feed the server closed is not "Offline" (29 Dec 2026). */
import { afterDrop } from '../src/live/sse';

test('"Offline" only after two drops in a row with no answer at all', () => {
  expect(afterDrop(200, 0)).toBe('connecting'); // recycled, or a server deploy
  expect(afterDrop(503, 3)).toBe('connecting'); // the server answered: it is busy, not gone
  expect(afterDrop(0, 0)).toBe('connecting'); // the phone just woke up
  expect(afterDrop(0, 1)).toBe('offline');
});
