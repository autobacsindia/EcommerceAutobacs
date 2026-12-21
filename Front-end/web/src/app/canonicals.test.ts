/**
 * Canonical links: a page may only ever name ITSELF.
 *
 * The root layout used to carry the home page's canonical, so any page without its
 * own told Google "I am the home page"; and /products?page=2+ all named page 1.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { SITE_URL } from '@/lib/siteUrl';

jest.mock('@/lib/server-api', () => ({ getServerApiBase: () => 'http://api.test/api/v1' }));
jest.mock('@/components/home/store/StoreHome', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/home/store/storeData', () => ({ getStoreHomeData: jest.fn() }));
jest.mock('./products/(list)/ProductsClient', () => ({ __esModule: true, default: () => null }));

import { metadata as home } from './page';
import { metadata as reviewLink } from './review/[token]/layout';
import { metadata as rateLink } from './rate/[token]/layout';
import { generateMetadata as productsMetadata } from './products/(list)/page';

const canonicalOf = async (searchParams: Record<string, string | string[]>) =>
  (await productsMetadata({ searchParams: Promise.resolve(searchParams) })).alternates?.canonical;

describe('canonical links', () => {
  it('the root layout hands no canonical down; the home page has its own', () => {
    // Read as text: importing the root layout pulls in next/font and every provider.
    expect(readFileSync(join(__dirname, 'layout.tsx'), 'utf8')).not.toMatch(/^\s*alternates:/m);
    expect(home.alternates?.canonical).toBe(SITE_URL);
  });

  it.each([
    [{}, '/products'],
    [{ page: '1' }, '/products'],
    [{ page: 'abc' }, '/products'],
    [{ page: '3' }, '/products?page=3'],
    [{ page: ['2', '4'] }, '/products?page=4'],
    [{ page: '3', sort: 'price-asc' }, '/products'],
    [{ category: 'lights' }, '/products'],
  ])('/products with %j points at %s', async (params, path) => {
    expect(await canonicalOf(params as Record<string, string | string[]>)).toBe(`${SITE_URL}${path}`);
  });

  it('page 2+ also gets its own title', async () => {
    expect((await productsMetadata({ searchParams: Promise.resolve({ page: '2' }) })).title).toBe('All Products – Page 2');
  });

  it('personal review and rating links are never indexed', () => {
    for (const m of [reviewLink, rateLink]) expect(m.robots).toMatchObject({ index: false });
  });
});
