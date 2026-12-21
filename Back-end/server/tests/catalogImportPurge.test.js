/**
 * Bulk product imports purge the caches once per run (audit 2026-12-21).
 *
 * The WooCommerce brand import and the WordPress→Mongo sync wrote prices and
 * stock with no Redis/Cloudflare/Next purge, so imported prices sat behind the
 * caches until TTL. Every admin product write already purged.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import * as dbHandler from './db-handler.js';

const invalidateCache = jest.fn();
const revalidateFrontendTags = jest.fn(async () => {});
jest.unstable_mockModule('../middleware/cacheMiddleware.js', () => ({ invalidateCache, default: { invalidateCache } }));
jest.unstable_mockModule('../services/frontendRevalidator.js', () => ({ revalidateFrontendTags, default: { revalidateFrontendTags } }));

process.env.WORDPRESS_SITE_URL = process.env.WORDPRESS_SITE_URL || 'https://example.test';
process.env.WORDPRESS_API_KEY = process.env.WORDPRESS_API_KEY || 'test-key';
process.env.WORDPRESS_API_SECRET = process.env.WORDPRESS_API_SECRET || 'test-secret';

const { purgeAfterProductImport } = await import('../services/catalogImportPurge.js');
const BrandProductImportService = (await import('../services/brandProductImportService.js')).default;

jest.setTimeout(120000);

beforeEach(() => {
  invalidateCache.mockReset();
  revalidateFrontendTags.mockReset().mockResolvedValue(undefined);
});

describe('purgeAfterProductImport', () => {
  it('nothing written → nothing purged', () => {
    expect(purgeAfterProductImport({})).toBe(false);
    expect(invalidateCache).not.toHaveBeenCalled();
  });

  it('purges product caches and every written PDP tag', () => {
    purgeAfterProductImport({ products: [{ slug: 'a' }, { slug: 'b' }, {}] });
    expect(invalidateCache).toHaveBeenCalledWith('products');
    const tags = revalidateFrontendTags.mock.calls[0][0];
    expect(tags).toEqual(expect.arrayContaining(['product:list', 'product:a', 'product:b']));
  });

  it('category/brand changes purge those too', () => {
    purgeAfterProductImport({ products: [], categoriesChanged: true, brandsChanged: true });
    expect(invalidateCache).toHaveBeenCalledWith('products', 'categories', 'brands');
    expect(revalidateFrontendTags.mock.calls[0][0]).toEqual(expect.arrayContaining(['category:list']));
  });
});

describe('brand import run', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => { await dbHandler.closeDatabase(); });

  it('purges once at the end with the imported products', async () => {
    const svc = new BrandProductImportService();
    svc.delayBetweenBatches = 0;
    jest.spyOn(svc, 'getTotalProductCountByBrand').mockResolvedValue(2);
    jest.spyOn(svc, 'fetchProductsByBrandFromWordPress').mockResolvedValue([{ id: 1 }, { id: 2 }]);
    jest.spyOn(svc, 'importSingleProduct')
      .mockResolvedValueOnce({ success: true, product: { slug: 'tyre-1' }, isNew: true })
      .mockResolvedValueOnce({ success: false, error: 'bad' });

    const out = await svc.importBrandProducts(`job-${Date.now()}`, 'Brand', new mongoose.Types.ObjectId());
    expect(out.success).toBe(true);
    expect(invalidateCache).toHaveBeenCalledTimes(1);
    expect(revalidateFrontendTags.mock.calls[0][0]).toContain('product:tyre-1');
  });
});
