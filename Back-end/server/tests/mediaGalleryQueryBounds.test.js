/**
 * Public /media/gallery and /media/videos (audit 2026-12-21).
 *
 * Before: `album`/`category` went straight into $regex (a pattern like "(a+)+$"
 * ran on Mongo; "(" threw a 500), `limit=0` returned the whole collection and
 * `limit=abc` was a 500. /media/articles already had these rules; these two
 * routes were missed.
 */
import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import MediaItem from '../models/MediaItem.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1/media';

describe('public media lists bound and escape their query', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterEach(async () => { await dbHandler.clearDatabase(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const seed = (n, extra) => MediaItem.insertMany(
    Array.from({ length: n }, (_, i) => ({ title: `m${i}`, url: `https://x.test/${i}`, ...extra })),
  );

  it.each([['gallery', 'image', 'album'], ['videos', 'video', 'category']])(
    '/%s: limit=0 does not return everything, limit=abc is not a 500',
    async (ep, type) => {
      await seed(70, { type });
      const zero = await request(app).get(`${BASE}/${ep}?limit=0`).expect(200);
      expect(zero.body.data.length).toBe(1);
      const big = await request(app).get(`${BASE}/${ep}?limit=100000`).expect(200);
      expect(big.body.data.length).toBe(60);
      const junk = await request(app).get(`${BASE}/${ep}?limit=abc&page=xyz`).expect(200);
      expect(junk.body.pagination.page).toBe(1);
      expect(junk.body.pagination.limit).toBeGreaterThan(0);
    },
  );

  it.each([['gallery', 'image', 'album'], ['videos', 'video', 'category']])(
    '/%s: the filter is literal text, not a regex',
    async (ep, type, field) => {
      await seed(1, { type, [field]: 'Hilux (AN120)' });
      await seed(1, { type, [field]: 'Other' });
      const exact = await request(app).get(`${BASE}/${ep}?${field}=${encodeURIComponent('hilux (an120)')}`).expect(200);
      expect(exact.body.data).toHaveLength(1);
      const wildcard = await request(app).get(`${BASE}/${ep}?${field}=${encodeURIComponent('.*')}`).expect(200);
      expect(wildcard.body.data).toHaveLength(0);
      await request(app).get(`${BASE}/${ep}?${field}=${encodeURIComponent('(')}`).expect(200);
    },
  );
});
