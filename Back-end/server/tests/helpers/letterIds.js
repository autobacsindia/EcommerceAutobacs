import mongoose from 'mongoose';

/**
 * Object ids for tests that search by typed text.
 *
 * The number shown for a return or an order is the last 8 characters of its id, and the
 * lists search it. With a random id, a typed "500" or "48213" now and then sits inside
 * some row's number and matches a row the test did not mean. Here those 8 characters are
 * letters only (a–f), so no typed digits can ever match them. Ids are unique within a
 * test file and increase, as real ones do.
 */
let n = 0;
export function letterOid() {
  let rest = n;
  n += 1;
  let tail = '';
  for (let i = 0; i < 8; i += 1) {
    tail = 'abcdef'[rest % 6] + tail;
    rest = Math.floor(rest / 6);
  }
  return new mongoose.Types.ObjectId(`65f000000000000a${tail}`);
}
