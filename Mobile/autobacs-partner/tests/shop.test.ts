/// <reference types="node" />
// Run: npm test. Buying from Carkart: the send key, and the flows against the demo API
// (src/shop/mockCore.ts), which answers with the real server's codes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMockShop } from '../src/shop/mockCore.ts';
import { parseWaiting, sendKeys, sendResult, type KeyStore } from '../src/shop/sendKey.ts';
import { linkEnded, newerCart, outcomeUnknown, problemLines, productQuery, readQty, shopClosed, sideOf, single, webLink } from '../src/shop/rules.ts';
import { checkForm, startForm, toInput } from '../src/shop/sendForm.ts';
import { dayLabel, lineProblem, orderLabel, paymentLabel, quoteLabel, skipReason, stepLabel } from '../src/shop/words.ts';
import type { Cart, SendInput, ShopFilters } from '../src/shop/types.ts';

class Refused extends Error {
  status: number; code?: string; extra: Record<string, unknown>;
  constructor(m: string, status: number, code?: string, extra: Record<string, unknown> = {}) { super(m); this.status = status; this.code = code; this.extra = extra; }
}
const demo = (clock?: () => number) => createMockShop({ fail: (m, s, c, x) => new Refused(m, s, c, x), clock });
const code = (c: string) => (e: unknown) => (e as Refused).code === c;
const phone = () => {
  let v: string | null = null;
  const store: KeyStore = { get: () => v, set: (x) => { v = x; } };
  return { store, read: () => v };
};
const counter = () => { let n = 0; return () => `key-0000${++n}`; };
const to = { fullName: 'Anu', phone: '9876543210', houseNumber: '4B', addressLine1: 'MG Road', addressLine2: '', landmark: '', city: 'Kochi', state: 'Kerala', postalCode: '682024' };
const order = (clientKey: string, note?: string): SendInput => ({ clientKey, shippingAddress: to, ...(note ? { note } : {}) });

// ── the key ──
test('the key is on the phone before anything is sent, and survives a restart', () => {
  const p = phone();
  const first = sendKeys(p.store, counter());
  const key = first.take('a1');
  assert.equal(parseWaiting(p.read())?.key, key);
  assert.equal(first.take('a1'), key, 'a second try uses the same key');
  const afterRestart = sendKeys(p.store, () => 'another-key');
  assert.equal(afterRestart.waiting('a1'), true);
  assert.equal(afterRestart.take('a1'), key);
});
test('only an answer ends a key; a refusal keeps it but stops the warning', () => {
  const p = phone();
  const k = sendKeys(p.store, counter());
  const key = k.take('a1');
  k.refused(key);
  assert.equal(k.waiting('a1'), false);
  assert.equal(sendKeys(p.store, counter()).waiting('a1'), false, 'also after a restart');
  assert.equal(k.take('a1'), key);
  assert.equal(k.waiting('a1'), true);
  k.done('some-other-key');
  assert.equal(k.take('a1'), key);
  k.done(key);
  assert.equal(k.waiting('a1'), false);
  assert.notEqual(k.take('a1'), key);
});
test("another account never uses this one's key", () => {
  const k = sendKeys(phone().store, counter());
  const key = k.take('a1');
  assert.equal(k.waiting('a2'), false);
  assert.notEqual(k.take('a2'), key);
});
test('a phone that cannot save still repeats the key while the app is open', () => {
  const k = sendKeys({ get: () => { throw new Error('no'); }, set: () => { throw new Error('no'); } }, counter());
  assert.equal(k.take('a1'), k.take('a1'));
});
test('a damaged saved key is ignored', () => {
  for (const raw of [null, '', 'x', '{}', '{"key":"short","account":"a"}', '{"key":"has space in","account":"a"}', 'null']) assert.equal(parseWaiting(raw), null);
});

// ── sending ──
test('an answer that got lost: the retry gives back the same order, not a second one', async () => {
  const d = demo();
  const before = d.quotes.length;
  const k = sendKeys(phone().store, counter());
  const key = k.take('a1');
  await assert.rejects(d.api.send(order(key, 'lost')), (e) => outcomeUnknown(e as Refused));
  const r = await d.api.send(order(k.take('a1'), 'lost'));
  assert.equal(r.replayed, true);
  assert.equal(d.quotes.length, before + 1);
  const left = (await d.api.cart()).lineCount;
  assert.equal(left, 0);
  assert.equal(sendResult(r.replayed, left), 'sent');
});
test('a cart changed after the lost send is kept, and the buyer is told it was not sent', async () => {
  const d = demo();
  await assert.rejects(d.api.send(order('key-00001', 'lost')));
  await d.api.setItem('p3', null, 1);
  const r = await d.api.send(order('key-00001'));
  const cart = await d.api.cart();
  assert.equal(r.quote.lines.length, 1);
  assert.equal(cart.lineCount, 2);
  assert.equal(sendResult(r.replayed, cart.lineCount), 'earlier');
  assert.equal(sendResult(false, 1), 'sent');
});
test('a cart with a product that cannot be ordered names it', async () => {
  const d = demo();
  d.products[0].availability = 'out';
  const cart = await d.api.cart();
  assert.equal(cart.canSend, false);
  assert.equal(cart.lines[0].unitPricePaise, null);
  await assert.rejects(d.api.send(order('key-00001')), (e) => {
    const lines = problemLines(e as Refused);
    assert.deepEqual(lines.map((l) => [l.name, lineProblem(l.state)]), [['Brake pads, front', 'Out of stock']]);
    return true;
  });
  assert.deepEqual(problemLines(new Refused('x', 409, 'CART_EMPTY')), []);
  assert.deepEqual(problemLines(new Refused('x', 409, 'CART_PROBLEMS', { lines: 'odd' })), []);
});
test('the send form asks for what the server needs and sends only that', () => {
  const f = startForm({ company: { legalName: 'X', gstin: '', gstinOk: true }, contact: { name: 'Anu', phone: '98' }, lastShippingAddress: null, lastBillingAddress: null });
  assert.deepEqual(Object.keys(checkForm(f)).sort(), ['shippingAddress.addressLine1', 'shippingAddress.city', 'shippingAddress.houseNumber', 'shippingAddress.postalCode', 'shippingAddress.state']);
  const good = { ...f, shipping: { ...to, city: ' Kochi ' } };
  assert.deepEqual(checkForm(good), {});
  assert.deepEqual(toInput(good, 'key-00001'), order('key-00001'));
  assert.equal(checkForm({ ...good, sameBilling: false })['billingAddress.city'], 'Enter the city');
});

// ── tapping twice ──
test('a second tap while the first is on its way does nothing', async () => {
  const run = single();
  let calls = 0;
  let finish = () => {};
  const slow = () => { calls += 1; return new Promise<string>((r) => { finish = () => r('ok'); }); };
  const a = run(slow);
  assert.equal(await run(slow), undefined);
  finish();
  assert.equal(await a, 'ok');
  assert.equal(calls, 1);
  await assert.rejects(run(async () => { throw new Error('x'); }));
  assert.equal(await run(async () => 'again'), 'again', 'free again after an error');
});

// ── accepting ──
test('accept: once, and safe to repeat', async () => {
  const d = demo();
  const before = d.orders.length;
  const q = await d.api.quote('q2');
  const a = await d.api.accept('q2', q.version);
  const b = await d.api.accept('q2', q.version);
  assert.equal(a.orderId, b.orderId);
  assert.equal(d.orders.length, before + 1);
  assert.equal(a.quote.state, 'accepted');
  assert.equal(a.quote.canAccept, false);
});
test('a quote sales changed meanwhile is refused; the new prices must be seen first', async () => {
  const d = demo();
  const seen = await d.api.quote('q3');
  await assert.rejects(d.api.accept('q3', seen.version), code('QUOTE_CHANGED'));
  const now = await d.api.quote('q3');
  assert.notEqual(now.totalPaise, seen.totalPaise);
  await assert.rejects(d.api.accept('q3', seen.version), code('QUOTE_CHANGED'));
  assert.equal((await d.api.accept('q3', now.version)).quote.totalPaise, now.totalPaise);
});
test('expired and changing quotes cannot be accepted', async () => {
  const d = demo();
  await assert.rejects(d.api.accept('q4', 1), code('QUOTE_EXPIRED'));
  await assert.rejects(d.api.accept('q5', 1), code('QUOTE_CHANGED'));
  assert.equal((await d.api.quote('q4')).canAccept, false);
});

// ── orders ──
test('order again fills the cart and says what was left out', async () => {
  const r = await demo().api.again('o2');
  assert.deepEqual(r.skipped.map((s) => skipReason(s.reason)), ['Out of stock']);
  assert.equal(r.cart.lines.some((l) => l.productId === 'p3'), true);
});
test('only web links open, and an ended pay link is not offered', () => {
  assert.equal(webLink('https://rzp.io/x'), 'https://rzp.io/x');
  for (const bad of ['http://x.in', 'javascript:alert(1)', 'upi://pay', '', null, undefined]) assert.equal(webLink(bad), null);
  assert.equal(linkEnded({ expiresAt: '2026-01-01T00:00:00Z' }, Date.parse('2026-01-01T00:00:00Z')), true);
  assert.equal(linkEnded({ expiresAt: '2026-01-02T00:00:00Z' }, Date.parse('2026-01-01T00:00:00Z')), false);
  assert.equal(linkEnded({ expiresAt: null }), false);
});

// ── what is shown ──
test('a server without the shop, or a role that is off, gets a plain message', () => {
  assert.equal(shopClosed(new Refused('Not found.', 404, 'NOT_FOUND'))?.title, 'Carkart is not open yet');
  assert.equal(shopClosed(new Refused('Not found.', 404, 'NOT_FOUND'), true)?.title, 'Not found');
  assert.deepEqual(shopClosed(new Refused('Buying is off.', 403, 'SUPPLIER_ROLE')), { title: 'Buying is not switched on', body: 'Buying is off.' });
  assert.equal(shopClosed(new Refused('Slow', 0, 'TIMEOUT')), null);
  assert.equal(shopClosed(new Refused('Broken', 500)), null);
});
test('a word this app does not know is shown as it is, never as "Paid"', () => {
  assert.deepEqual(quoteLabel('on_review'), { text: 'On review', tone: 'plain', hint: '' });
  assert.equal(orderLabel('partly_shipped').text, 'Partly shipped');
  assert.equal(paymentLabel('partially_paid').text, 'Partially paid');
  assert.equal(paymentLabel('').text, 'Not known yet');
  assert.equal(orderLabel('constructor').text, 'Constructor');
  assert.equal(stepLabel('at_hub'), 'At hub');
  assert.equal(skipReason('cart_full'), 'Your cart is full');
});
test('days are Indian days', () => {
  assert.match(dayLabel('2026-12-22'), /^22 Dec/);
  assert.match(dayLabel('2026-12-21T20:00:00Z'), /^22 Dec/);
  assert.equal(dayLabel(null), '');
  assert.equal(dayLabel('soon'), '');
});
test('a late answer never replaces a newer cart', () => {
  const at = (rev: number) => ({ rev, lines: [], lineCount: 0, subtotalPaise: 0, canSend: false }) as Cart;
  assert.equal(newerCart(at(5), at(4)).rev, 5);
  assert.equal(newerCart(at(5), at(6)).rev, 6);
  assert.equal(newerCart(undefined, at(1)).rev, 1);
});
test('quantities are whole numbers from 1 to 10,000', () => {
  assert.equal(readQty('10000'), 10000);
  for (const bad of ['', '0', '10001', '1.5', '-2', 'abc']) assert.equal(readQty(bad), null);
});
test('only filters in use are sent', () => {
  const none: ShopFilters = { q: ' ', category: null, brand: null, vehicle: null, inStock: false, sort: 'relevance' };
  assert.equal(productQuery(none, null), '');
  assert.equal(productQuery({ ...none, q: 'brake pad', brand: { value: 'A&B', label: 'A&B' }, inStock: true, sort: 'name' }, 'c/1'), '?q=brake+pad&brand=A%26B&inStock=true&sort=name&cursor=c%2F1');
});
test('which half of the app opens', () => {
  assert.equal(sideOf({ warehouse: true, buyer: false }, 'buy'), 'stock');
  assert.equal(sideOf({ warehouse: false, buyer: true }, 'stock'), 'buy');
  assert.equal(sideOf({ warehouse: true, buyer: true }, 'stock'), 'stock');
  assert.equal(sideOf({ warehouse: true, buyer: true }, 'buy'), 'buy');
});
