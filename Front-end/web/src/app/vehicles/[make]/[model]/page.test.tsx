/**
 * @jest-environment node
 */

/**
 * /vehicles/[make]/[model] had the HOMEPAGE as its canonical (a client page
 * inheriting the root layout's) and no products in its HTML. Since 2026-12-10 it
 * is the vehicle's canonical page itself (/model/<slug> redirects here).
 */

const lookupMakeModel = jest.fn();
jest.mock('@/lib/vehicleExistence', () => ({ lookupMakeModel: (a: string, b: string) => lookupMakeModel(a, b) }));
const vehicleListingSeed = jest.fn();
jest.mock('@/lib/vehicleMetadata', () => ({
  vehicleListingSeed: (s: string, p: number) => vehicleListingSeed(s, p),
  buildVehicleMetadata: jest.requireActual('@/lib/vehicleMetadata').buildVehicleMetadata,
  vehicleJsonLd: jest.requireActual('@/lib/vehicleMetadata').vehicleJsonLd,
  fetchVehicle: jest.fn(),
}));
jest.mock('@/components/vehicles/VehicleModelListing', () => ({ __esModule: true, default: () => null }));

import Page, { generateMetadata } from './page';

/** The page now returns <><JsonLd/><Listing/></>: the listing element, by its props. */
const listingOf = (el: unknown, prop: string) =>
  (([] as unknown[]).concat((el as { props: { children: unknown } }).props.children) as Array<{ props: Record<string, unknown> }>)
    .find((c) => c && typeof c === 'object' && prop in (c.props ?? {}))!;

const props = { params: Promise.resolve({ make: 'Toyota', model: 'Hilux%20Travo' }) };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, vehicle: { make: 'Toyota', model: 'Hilux Travo', name: 'Toyota Hilux Travo' } }),
  })) as unknown as typeof fetch;
});
afterEach(() => jest.restoreAllMocks());

describe('/vehicles/[make]/[model]', () => {
  it('is its own canonical (stored spelling), never the homepage or /model/<slug>', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'found', vehicle: { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo' } });
    const meta = await generateMetadata(props);
    expect(lookupMakeModel).toHaveBeenCalledWith('Toyota', 'Hilux Travo');
    expect(meta.alternates?.canonical).toBe('/vehicles/Toyota/Hilux%20Travo');
    expect(String(meta.title)).toContain('Hilux Travo');
    expect(meta.robots).toBeUndefined();
  });

  it('a differently-cased URL still names the stored spelling as canonical', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'found', vehicle: { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo' } });
    const meta = await generateMetadata({ params: Promise.resolve({ make: 'toyota', model: 'hilux%20travo' }) });
    expect(meta.alternates?.canonical).toBe('/vehicles/Toyota/Hilux%20Travo');
  });

  it('renders the listing seeded with page 1 products', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'found', vehicle: { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo' } });
    const seed = { page: 1, products: [{ _id: 'p1', slug: 'a' }], total: 1 };
    vehicleListingSeed.mockResolvedValue(seed);
    const el = (await Page(props)) as { props: Record<string, unknown> };
    expect(vehicleListingSeed).toHaveBeenCalledWith('toyota-hilux-travo', 1);
    expect(listingOf(el, 'pageNumber').props).toMatchObject({ slug: 'toyota-hilux-travo', pageNumber: 1, initialData: seed });
  });

  it('renders Car + CollectionPage + ItemList + BreadcrumbList from the same seed', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'found', vehicle: { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo' } });
    vehicleListingSeed.mockResolvedValue({ page: 1, products: [{ _id: 'p1', slug: 'a' }, { _id: 'p2', slug: 'b' }], total: 30 });
    const el = await Page(props);
    const data = listingOf(el, 'data').props.data as { '@graph': Array<Record<string, any>> };
    expect(data['@graph'].map((n) => n['@type'])).toEqual(['Car', 'CollectionPage', 'ItemList', 'BreadcrumbList']);
    const list = data['@graph'][2];
    expect(list.numberOfItems).toBe(30);
    expect(list.itemListElement.map((e: { position: number }) => e.position)).toEqual([1, 2]);
    expect(data['@graph'][1].name).toBe('Toyota Hilux Travo Accessories | Autobacs India');
  });

  it('on a lookup failure: noindex metadata and a retryable error, not a cached page', async () => {
    lookupMakeModel.mockResolvedValue({ status: 'error' });
    await expect(generateMetadata(props)).resolves.toMatchObject({ robots: { index: false } });
    await expect(Page(props)).rejects.toThrow('Vehicle lookup failed');
    expect(vehicleListingSeed).not.toHaveBeenCalled();
  });
});
