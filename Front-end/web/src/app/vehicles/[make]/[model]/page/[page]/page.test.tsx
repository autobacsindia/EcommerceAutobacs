/**
 * @jest-environment node
 */

/**
 * /vehicles/[make]/[model]/page/[n] — deeper listing pages (moved from
 * /model/<slug>/page/<n> on 2026-12-10). Self-canonical, 404 past the last page
 * only when the count is KNOWN, and page 1 lives at the unpaged URL.
 */

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
const permanentRedirect = jest.fn((to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); });
jest.mock('next/navigation', () => ({
  notFound: () => notFound(),
  permanentRedirect: (to: string) => permanentRedirect(to),
}));

const lookupMakeModel = jest.fn();
jest.mock('@/lib/vehicleExistence', () => ({ lookupMakeModel: (a: string, b: string) => lookupMakeModel(a, b) }));
const vehiclePageCount = jest.fn();
const vehicleListingSeed = jest.fn();
jest.mock('@/lib/vehicleMetadata', () => ({
  vehiclePageCount: (s: string) => vehiclePageCount(s),
  vehicleListingSeed: (s: string, p: number) => vehicleListingSeed(s, p),
  buildVehicleMetadata: jest.requireActual('@/lib/vehicleMetadata').buildVehicleMetadata,
  vehicleJsonLd: jest.requireActual('@/lib/vehicleMetadata').vehicleJsonLd,
}));
jest.mock('@/components/vehicles/VehicleModelListing', () => ({ __esModule: true, default: () => null }));

import Page, { generateMetadata } from './page';

/** The page now returns <><JsonLd/><Listing/></>: the listing element, by its props. */
const listingOf = (el: unknown, prop: string) =>
  (([] as unknown[]).concat((el as { props: { children: unknown } }).props.children) as Array<{ props: Record<string, unknown> }>)
    .find((c) => c && typeof c === 'object' && prop in (c.props ?? {}))!;

const HILUX = { slug: 'toyota-hilux', make: 'Toyota', model: 'Hilux' };
const props = (page: string) => ({ params: Promise.resolve({ make: 'toyota', model: 'hilux', page }) });

beforeEach(() => {
  jest.clearAllMocks();
  lookupMakeModel.mockResolvedValue({ status: 'found', vehicle: HILUX });
  vehiclePageCount.mockResolvedValue(5);
  vehicleListingSeed.mockResolvedValue({ page: 3, products: [], total: 50 });
});

describe('/vehicles/[make]/[model]/page/[page]', () => {
  it('self-canonicalises to the stored spelling', async () => {
    const meta = await generateMetadata(props('3'));
    expect(meta.alternates?.canonical).toBe('/vehicles/Toyota/Hilux/page/3');
    expect(String(meta.title)).toContain('Page 3');
  });

  it('renders the listing for that page', async () => {
    const el = (await Page(props('3'))) as { props: Record<string, unknown> };
    expect(vehicleListingSeed).toHaveBeenCalledWith('toyota-hilux', 3);
    expect(listingOf(el, 'pageNumber').props).toMatchObject({ slug: 'toyota-hilux', pageNumber: 3 });
  });

  it.each(['1', '0', 'abc'])('page %s → the unpaged URL (one canonical for page 1)', async (p) => {
    await expect(Page(props(p))).rejects.toThrow('NEXT_REDIRECT /vehicles/Toyota/Hilux');
    await expect(generateMetadata(props(p))).rejects.toThrow('NEXT_REDIRECT /vehicles/Toyota/Hilux');
  });

  it('404s a page past the last one', async () => {
    await expect(Page(props('6'))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(generateMetadata(props('6'))).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders (never 404s) when the page count could not be read', async () => {
    vehiclePageCount.mockResolvedValue(null);
    await expect(Page(props('40'))).resolves.toBeTruthy();
  });

  it('a failed vehicle lookup is a retryable error, not a 404 or a redirect', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'error' });
    await expect(Page(props('3'))).rejects.toThrow('Vehicle lookup failed');
    expect(notFound).not.toHaveBeenCalled();
    expect(permanentRedirect).not.toHaveBeenCalled();
  });
});
