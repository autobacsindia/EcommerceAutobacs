import { createSalesApi, type OrderRating } from '../src/api/sales';
import type { Http } from '../src/api/http';
import { ratingFrom, ratingView } from '../src/lib/orderRating';

const none: OrderRating = { rating: null, rated: false, canShareLink: false };
const rating: NonNullable<OrderRating['rating']> = {
  stars: 5, comment: '', source: 'salesperson-link', createdAt: '2026-12-20T05:00:00Z', editCount: 0, salesperson: null, sentBy: { id: 'u1', name: 'Asha' }, sameNetworkAsSender: false,
};

test('what the block shows', () => {
  expect(ratingView(none, false)).toBe('hidden');
  expect(ratingView(none, true)).toBe('none');
  expect(ratingView({ ...none, canShareLink: true }, false)).toBe('share');
  // A salesman is told it is rated, never the stars (the server leaves them out).
  expect(ratingView({ ...none, rated: true }, false)).toBe('rated');
  expect(ratingView({ ...none, rated: true, rating }, true)).toBe('rating');
});

test('where a rating came from', () => {
  expect(ratingFrom(rating)).toMatch(/^[^·]*20 Dec[^·]* · from the WhatsApp link sent by Asha$/);
  expect(ratingFrom({ ...rating, source: 'link', sentBy: null, editCount: 2 })).toMatch(/· from the email link · changed 2 times$/);
});

test('the order is read, and a link is made only by a POST; a refusal reaches the screen', async () => {
  const calls: string[] = [];
  const http = {
    get: async (p: string) => { calls.push(`GET ${p}`); return none; },
    post: async (p: string) => { calls.push(`POST ${p}`); throw new Error('The customer has already rated this order.'); },
  } as unknown as Http;
  const api = createSalesApi(http);
  await api.orderRating('o/1');
  await expect(api.ratingLink('o1')).rejects.toThrow('already rated');
  expect(calls).toEqual(['GET /order-ratings/panel/order/o%2F1', 'POST /order-ratings/panel/order/o1/share-link']);
});
