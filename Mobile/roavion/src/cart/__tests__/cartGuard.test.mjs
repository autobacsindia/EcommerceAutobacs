/** Cart answers arriving out of order. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCartGuard } from '../cartGuard.ts';

test('a read sent before an add cannot put the old cart back', () => {
  const g = createCartGuard();
  const read = g.startRead();
  const add = g.startWrite();
  assert.equal(add.accept(), true);
  add.done();
  assert.equal(read(), false);
  assert.equal(g.startRead()(), true); // the next read is fine
});

test('a read sent while an add is running is not used, even if it lands last', () => {
  const g = createCartGuard();
  const add = g.startWrite();
  const read = g.startRead();
  add.accept();
  add.done();
  assert.equal(read(), false);
});

test('of two reads the newer one stays (launch cart, then the account cart after sign-in)', () => {
  const g = createCartGuard();
  const launch = g.startRead();
  const signedIn = g.startRead();
  assert.equal(signedIn(), true);
  assert.equal(launch(), false);
});

test('of two writes the later one stays', () => {
  const g = createCartGuard();
  const [first, second] = [g.startWrite(), g.startWrite()];
  assert.equal(second.accept(), true);
  assert.equal(first.accept(), false);
});

test('a failed write does not block later reads', () => {
  const g = createCartGuard();
  g.startWrite().done();
  assert.equal(g.startRead()(), true);
});

test('after sign-out nothing already on its way refills the cart', () => {
  const g = createCartGuard();
  const [read, write] = [g.startRead(), g.startWrite()];
  g.reset();
  assert.equal(read(), false);
  assert.equal(write.accept(), false);
  write.done();
  assert.equal(g.startRead()(), true);
});
