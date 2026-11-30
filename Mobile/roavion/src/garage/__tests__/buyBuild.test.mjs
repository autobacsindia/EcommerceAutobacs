// "Buy this build": what each server answer does, the one-line result, and that a
// retry (double tap, dropped connection) never puts a part in the cart twice.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SHOWROOM_CAR as car } from '../slots.ts';
import { emptyBuild, fitPart, planCart, setLook, setPaint, setWheels } from '../build.ts';
import { buyBuild, buyHadProblems, buySummary, classifyAddError, looksNote, skipNote } from '../buyBuild.ts';

const part = (id, name = id, extra = {}) => ({ productId: id, slug: id, name, image: '', needsOption: false, ...extra });

/** What ApiError carries. */
const apiError = (status, message) => Object.assign(new Error(message), { name: 'ApiError', status });
const NO_NET = apiError(0, 'No internet connection. Please check your network and try again.');

/**
 * A stand-in for the server cart: it keeps quantities, refuses some products the
 * way routes/cart.js does, and can drop the connection on a chosen add — either
 * before the server saved it, or AFTER (the reply is lost on the way back).
 */
function fakeServer({ refuse = {}, dropOn = null, dropAfterSave = false } = {}) {
  const qty = new Map();
  let calls = 0;
  return {
    qty,
    get calls() {
      return calls;
    },
    ids: () => [...qty.keys()],
    add: async (p) => {
      calls += 1;
      if (refuse[p.productId]) throw refuse[p.productId];
      if (dropOn === p.productId) {
        dropOn = null; // the network comes back for the retry
        if (dropAfterSave) qty.set(p.productId, (qty.get(p.productId) ?? 0) + 1);
        throw NO_NET;
      }
      qty.set(p.productId, (qty.get(p.productId) ?? 0) + 1);
    },
  };
}

function fourPartBuild() {
  let b = emptyBuild(car);
  b = fitPart(car, b, 'bumper', part('bumper1', 'Winch bumper'));
  b = fitPart(car, b, 'snorkel', part('snork1', 'Ram snorkel'));
  b = fitPart(car, b, 'roof-rack', part('rack1', 'Platform rack'));
  b = fitPart(car, b, 'winch', part('winch1', '12k winch'));
  return b;
}

// ── which server answers skip a part and which stop the run ────────────────

test('server answers about one product skip that part; anything else stops', () => {
  assert.equal(classifyAddError(apiError(404, 'Product not found or not available')), 'not-sold');
  assert.equal(classifyAddError(apiError(400, 'This item is out of stock')), 'out-of-stock');
  assert.equal(classifyAddError(apiError(400, 'This model is out of stock')), 'out-of-stock');
  assert.equal(classifyAddError(apiError(400, 'This item is on backorder — please enquire to order it')), 'backorder');
  assert.equal(classifyAddError(apiError(400, 'Please select a variant before adding to cart')), 'needs-option');
  assert.equal(classifyAddError(apiError(400, 'Selected variant is no longer available')), 'needs-option');
  assert.equal(classifyAddError(apiError(400, 'Something odd')), 'refused');
  // No connection, rate limit, server down, a 403 after the CSRF retry: stop.
  for (const status of [0, 401, 403, 408, 429, 500, 502, 503]) assert.equal(classifyAddError(apiError(status, 'x')), 'stop', String(status));
  // Not even an ApiError (a bug, an abort): stop, never guess it was skipped.
  assert.equal(classifyAddError(new Error('boom')), 'stop');
  assert.equal(classifyAddError(undefined), 'stop');
  assert.equal(classifyAddError({ status: '404' }), 'stop');
});

// ── the run ─────────────────────────────────────────────────────────────────

test('happy path: every real part added once, in slot order, one at a time', async () => {
  const server = fakeServer();
  let inFlight = 0;
  let maxInFlight = 0;
  const r = await buyBuild(planCart(car, fourPartBuild(), server.ids()), async (p) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((res) => setTimeout(res, 1));
    await server.add(p);
    inFlight -= 1;
  });
  assert.equal(maxInFlight, 1, 'never two cart writes at once');
  assert.deepEqual(r.added.map((p) => p.productId), ['bumper1', 'snork1', 'rack1', 'winch1']);
  assert.deepEqual([...server.qty.values()], [1, 1, 1, 1]);
  assert.equal(r.stopped, null);
  assert.equal(buySummary(r), '4 parts added');
  assert.equal(buyHadProblems(r), false);
});

test('out of stock / no longer sold: skipped, the rest still go in', async () => {
  const server = fakeServer({
    refuse: { bumper1: apiError(400, 'This item is out of stock'), rack1: apiError(404, 'Product not found or not available') },
  });
  const r = await buyBuild(planCart(car, fourPartBuild(), []), server.add);
  assert.deepEqual(r.added.map((p) => p.productId), ['snork1', 'winch1']);
  assert.deepEqual(r.skipped.map((s) => [s.part.productId, s.reason]), [['bumper1', 'out-of-stock'], ['rack1', 'not-sold']]);
  assert.equal(buySummary(r), '2 parts added · Winch bumper is out of stock · Platform rack is no longer sold');
  assert.equal(buyHadProblems(r), true);
});

test('the example line: 4 added, one out of stock', async () => {
  let b = fourPartBuild();
  b = fitPart(car, b, 'side-step', part('step1', 'Rock slider'));
  const server = fakeServer({ refuse: { bumper1: apiError(400, 'This item is out of stock') } });
  const r = await buyBuild(planCart(car, b, []), server.add);
  assert.equal(buySummary(r), '4 parts added · Winch bumper is out of stock');
});

test('many refusals are counted, not listed, so the line stays one line', async () => {
  const oos = apiError(400, 'This item is out of stock');
  const server = fakeServer({ refuse: { bumper1: oos, snork1: oos, rack1: oos } });
  const r = await buyBuild(planCart(car, fourPartBuild(), []), server.add);
  assert.equal(buySummary(r), "1 part added · 3 parts can't be bought right now");
});

test('network drop part-way: stops, says so, and a second tap adds only the rest', async () => {
  const server = fakeServer({ dropOn: 'rack1' });
  const b = fourPartBuild();
  const first = await buyBuild(planCart(car, b, server.ids()), server.add);
  assert.deepEqual(first.added.map((p) => p.productId), ['bumper1', 'snork1']);
  assert.equal(first.stopped?.part.productId, 'rack1');
  assert.deepEqual(first.stopped?.notTried.map((p) => p.productId), ['winch1']);
  assert.equal(server.calls, 3, 'nothing tried after the drop');
  assert.equal(buySummary(first), '2 parts added · Lost connection — tap Buy this build again to add the rest');

  // Second tap plans from the cart as the server has it now.
  const second = await buyBuild(planCart(car, b, server.ids()), server.add);
  assert.deepEqual(second.added.map((p) => p.productId), ['rack1', 'winch1']);
  assert.deepEqual([...server.qty.values()], [1, 1, 1, 1], 'every part exactly once');
  assert.equal(buySummary(second), '2 parts added');
});

test('reply lost after the server saved it: re-reading the cart stops a double add', async () => {
  const server = fakeServer({ dropOn: 'rack1', dropAfterSave: true });
  const b = fourPartBuild();
  const first = await buyBuild(planCart(car, b, server.ids()), server.add);
  assert.equal(first.stopped?.part.productId, 'rack1');
  // The phone thinks rack1 failed, but the server has it. The retry reads the cart first.
  const second = await buyBuild(planCart(car, b, server.ids()), server.add);
  assert.deepEqual(second.added.map((p) => p.productId), ['winch1']);
  assert.deepEqual(second.alreadyInCart.map((p) => p.productId).sort(), ['bumper1', 'rack1', 'snork1']);
  assert.equal(server.qty.get('rack1'), 1, 'not doubled');
});

test('a double tap (second run against the updated cart) adds nothing', async () => {
  const server = fakeServer();
  const b = fourPartBuild();
  await buyBuild(planCart(car, b, server.ids()), server.add);
  const again = await buyBuild(planCart(car, b, server.ids()), server.add);
  assert.equal(again.added.length, 0);
  assert.deepEqual([...server.qty.values()], [1, 1, 1, 1]);
  assert.equal(buySummary(again), 'Everything in this build is already in your cart');
});

test('a part already in the cart is skipped and named in the count', async () => {
  const server = fakeServer();
  server.qty.set('snork1', 1);
  const r = await buyBuild(planCart(car, fourPartBuild(), server.ids()), server.add);
  assert.deepEqual(r.added.map((p) => p.productId), ['bumper1', 'rack1', 'winch1']);
  assert.equal(server.qty.get('snork1'), 1);
  assert.equal(buySummary(r), '3 parts added');
});

test('parts that need an option are never added blind', async () => {
  let b = fourPartBuild();
  b = fitPart(car, b, 'lift-kit', part('lift1', 'Lift kit', { needsOption: true }));
  const server = fakeServer();
  const r = await buyBuild(planCart(car, b, []), server.add);
  assert.equal(server.qty.has('lift1'), false);
  assert.equal(buySummary(r), '4 parts added · 1 part needs an option chosen first');
});

test('nothing added and some already in the cart says so', async () => {
  const server = fakeServer({ refuse: { winch1: apiError(400, 'This item is out of stock') } });
  ['bumper1', 'snork1', 'rack1'].forEach((id) => server.qty.set(id, 1));
  const r = await buyBuild(planCart(car, fourPartBuild(), server.ids()), server.add);
  assert.equal(buySummary(r), '12k winch is out of stock · 3 parts already in your cart');
});

// ── no product, no cart ─────────────────────────────────────────────────────

test('paint, wheels and look-only parts never reach the cart', async () => {
  let b = emptyBuild(car);
  b = setPaint(car, b, 'black');
  b = setWheels(b, { design: 'beadlock', finish: 'black', size: '18', tyre: 'at' });
  b = setLook(car, b, 'snorkel', { version: 'pre-cleaner' });
  const plan = planCart(car, b, []);
  assert.deepEqual(plan, { add: [], alreadyInCart: [], needOption: [] }, 'button stays disabled: nothing to buy');
  const server = fakeServer();
  const r = await buyBuild(plan, server.add);
  assert.equal(server.calls, 0);
  assert.equal(buySummary(r), 'Nothing to add yet');
});

test('the looks line', () => {
  assert.equal(looksNote(0), 'Wheels, tyres and paint are looks only — not added to the cart.');
  assert.match(looksNote(1), /1 part on the car has no product picked yet\.$/);
  assert.match(looksNote(2), /2 parts on the car have no product picked yet\.$/);
});

test('the result line never shows a price', async () => {
  const server = fakeServer({ refuse: { bumper1: apiError(400, 'This item is out of stock') } });
  const r = await buyBuild(planCart(car, fourPartBuild(), []), server.add);
  assert.ok(!/₹|\d+,\d{3}|price|total/i.test(buySummary(r)));
});

test('each refusal has a short row note', () => {
  assert.equal(skipNote('out-of-stock'), 'Out of stock right now');
  assert.equal(skipNote('not-sold'), 'No longer sold');
  for (const r of ['out-of-stock', 'backorder', 'not-sold', 'needs-option', 'refused']) assert.ok(skipNote(r).length > 0, r);
});
