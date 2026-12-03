/**
 * @jest-environment node
 */

/** /model/[slug] passes page 1's server-fetched products and the vehicle to the listing. */

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
jest.mock('next/navigation', () => ({
  notFound: () => notFound(),
  permanentRedirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
}));

const lookupVehicle = jest.fn();
const vehicleListingSeed = jest.fn();
jest.mock('@/lib/vehicleMetadata', () => ({
  lookupVehicle: (s: string) => lookupVehicle(s),
  vehicleListingSeed: (s: string, p: number) => vehicleListingSeed(s, p),
  buildVehicleMetadata: async (slug: string) => ({ alternates: { canonical: `/model/${slug}` } }),
}));
jest.mock('@/lib/legacyTargetServer', () => ({ resolveLegacyTarget: jest.fn() }));
jest.mock('@/components/vehicles/VehicleModelListing', () => ({ __esModule: true, default: () => null }));

import Page, { generateMetadata } from './page';

const props = { params: Promise.resolve({ slug: 'toyota-hilux-travo' }) };

describe('/model/[slug]', () => {
  beforeEach(() => jest.clearAllMocks());

  it('seeds the listing with page 1 and the looked-up vehicle; canonical is itself', async () => {
    lookupVehicle.mockResolvedValue({ status: 'found', vehicle: { make: 'Toyota', model: 'Hilux Travo' } });
    const seed = { page: 1, products: [{ _id: 'p1', slug: 'a' }], total: 1 };
    vehicleListingSeed.mockResolvedValue(seed);
    const el = (await Page(props)) as { props: Record<string, unknown> };
    expect(vehicleListingSeed).toHaveBeenCalledWith('toyota-hilux-travo', 1);
    expect(el.props).toMatchObject({
      pageNumber: 1,
      initialData: seed,
      initialVehicle: { make: 'Toyota', model: 'Hilux Travo', slug: 'toyota-hilux-travo' },
    });
    await expect(generateMetadata(props)).resolves.toMatchObject({ alternates: { canonical: '/model/toyota-hilux-travo' } });
  });

  it('still renders (client loads the grid) when the server product fetch failed', async () => {
    lookupVehicle.mockResolvedValue({ status: 'found', vehicle: {} });
    vehicleListingSeed.mockResolvedValue(null);
    const el = (await Page(props)) as { props: Record<string, unknown> };
    expect(el.props.initialData).toBeNull();
  });

  // The product fetch starts alongside the lookup (optimization pass), so it may
  // already be in flight — what matters is that the lookup's 404 still wins.
  it('404s an unknown vehicle even with products returned', async () => {
    lookupVehicle.mockResolvedValue({ status: 'error' });
    vehicleListingSeed.mockResolvedValue({ page: 1, products: [{ _id: 'p1' }], total: 1 });
    await expect(Page(props)).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('starts the product fetch without waiting for the lookup', async () => {
    let release: (v: unknown) => void = () => {};
    lookupVehicle.mockReturnValue(new Promise((r) => { release = r; }));
    vehicleListingSeed.mockResolvedValue(null);
    const pending = Page(props);
    await Promise.resolve();
    expect(vehicleListingSeed).toHaveBeenCalledWith('toyota-hilux-travo', 1);
    release({ status: 'found', vehicle: {} });
    await pending;
  });
});
