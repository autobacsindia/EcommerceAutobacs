/**
 * @jest-environment node
 */

/**
 * /vehicles/[make] had the HOMEPAGE as its canonical and no links in its server
 * HTML. It now gets config-driven metadata with a self-canonical in the stored
 * spelling, and its models from the server.
 */

const buildPageMetadata = jest.fn(async (path: string, fb: { title: string }) => ({
  title: fb.title,
  alternates: { canonical: `http://localhost:3000${path}` },
}));
jest.mock('@/lib/pageSeo', () => ({ buildPageMetadata: (p: string, f: { title: string }) => buildPageMetadata(p, f) }));
const getVehiclesForMake = jest.fn();
jest.mock('@/lib/vehiclesServer', () => ({ getVehiclesForMake: (m: string) => getVehiclesForMake(m) }));
jest.mock('@/components/vehicles/MakeModels', () => ({ __esModule: true, default: () => null }));

import Page, { generateMetadata } from './page';

const landRover = [{ _id: '1', make: 'Land Rover', model: 'Defender', slug: 'land-rover-defender' }];

beforeEach(() => jest.clearAllMocks());

describe('/vehicles/[make]', () => {
  it('self-canonicalises in the stored spelling via buildPageMetadata', async () => {
    getVehiclesForMake.mockResolvedValue(landRover);
    const meta = await generateMetadata({ params: Promise.resolve({ make: 'land%20rover' }) });
    expect(buildPageMetadata).toHaveBeenCalledWith('/vehicles/Land%20Rover', expect.objectContaining({ title: expect.stringContaining('Land Rover') }));
    expect(meta.alternates?.canonical).toBe('http://localhost:3000/vehicles/Land%20Rover');
  });

  it('still produces metadata when the vehicle list is unavailable', async () => {
    getVehiclesForMake.mockResolvedValue(null);
    await generateMetadata({ params: Promise.resolve({ make: 'toyota' }) });
    expect(buildPageMetadata).toHaveBeenCalledWith('/vehicles/Toyota', expect.anything());
  });

  it('hands the server-fetched models to the client grid (null → client loads)', async () => {
    getVehiclesForMake.mockResolvedValue(landRover);
    const el = (await Page({ params: Promise.resolve({ make: 'Land%20Rover' }) })) as { props: Record<string, unknown> };
    expect(el.props).toEqual({ make: 'Land Rover', initialVehicles: landRover });
    getVehiclesForMake.mockResolvedValue(null);
    const el2 = (await Page({ params: Promise.resolve({ make: 'Land%20Rover' }) })) as { props: Record<string, unknown> };
    expect(el2.props.initialVehicles).toBeNull();
  });
});
