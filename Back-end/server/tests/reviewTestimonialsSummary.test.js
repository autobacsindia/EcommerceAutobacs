/**
 * GET /reviews/testimonials → `summary`, the site-wide score in the home-page
 * reviews header ("4.8 ★★★★★ Based on 1,234 reviews").
 *
 *   • weighted by each product's review count (one 5-star product with a single
 *     review must not drag the score to 5.0);
 *   • products with no reviews and soft-deleted products do not count;
 *   • null when nothing has been reviewed, and the testimonials still load;
 *   • the testimonials carry `createdAt` (the card's "2 weeks ago").
 */
const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: Product } = await import('../models/Product.js');
const { default: Review } = await import('../models/Review.js');
const { default: cacheService } = await import('../services/cacheService.js');

const URL = '/api/v1/reviews/testimonials';

beforeAll(async () => { await dbHandler.connect(); });
// The endpoint is response-cached (httpCache, tag 'reviews'); without this a
// later test would be served the previous test's body.
afterEach(async () => {
  await dbHandler.clearDatabase();
  await cacheService.invalidateTags('reviews');
  await cacheService.invalidatePattern('reviews');
});
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let p = 0;
const makeProduct = (over = {}) => {
  p += 1;
  return Product.create({ name: `Lamp ${p}`, description: 'A lamp', price: 999, stock: 'in', slug: `lamp-${p}`, isActive: true, ...over });
};

describe('GET /reviews/testimonials — site rating summary', () => {
  it('weights each product by its review count and skips deleted or unreviewed products', async () => {
    await makeProduct({ averageRating: 4.5, totalReviews: 100 });
    await makeProduct({ averageRating: 5, totalReviews: 1 });
    await makeProduct({ averageRating: 0, totalReviews: 0 });
    // Out of stock but live: still real customers' reviews.
    await makeProduct({ averageRating: 4, totalReviews: 9, isActive: false });
    // Soft-deleted: gone from the store, so gone from the score.
    await makeProduct({ averageRating: 1, totalReviews: 50, deletedAt: new Date() });

    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    // (4.5×100 + 5×1 + 4×9) / 110 = 4.4636… → 4.5
    expect(res.body.summary).toEqual({ average: 4.5, count: 110 });
  });

  it('is null when nothing has been reviewed, and the testimonials still load', async () => {
    await makeProduct();
    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    expect(res.body.summary).toBeNull();
    expect(res.body.testimonials).toEqual([]);
  });

  it('returns each testimonial with its date', async () => {
    const product = await makeProduct({ averageRating: 5, totalReviews: 1 });
    await Review.create({
      product: product._id, guestName: 'anshad', rating: 5, comment: 'Monster look on my Hilux.',
      isApproved: true, isTestimonial: true,
    });
    const res = await request(app).get(URL);
    expect(res.status).toBe(200);
    expect(res.body.testimonials).toHaveLength(1);
    expect(res.body.testimonials[0]).toMatchObject({ name: 'anshad', rating: 5 });
    expect(Number.isNaN(Date.parse(res.body.testimonials[0].createdAt))).toBe(false);
  });
});
