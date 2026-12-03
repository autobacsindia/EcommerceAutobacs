/**
 * @jest-environment node
 */
import { getActiveVehicles, getVehiclesForMake } from './vehiclesServer';

jest.mock('react', () => ({ ...jest.requireActual('react'), cache: (fn: unknown) => fn }));
jest.mock('@/services/vehicleService', () => ({ getVehicleImageUrl: (s: string) => (s === 'toyota-hilux' ? '/images/vehicles/hilux.jpg' : undefined) }));

function mockFetch(res: { ok?: boolean; body?: unknown } | Error) {
  global.fetch = jest.fn(async () => {
    if (res instanceof Error) throw res;
    return { ok: res.ok ?? true, status: res.ok === false ? 503 : 200, json: async () => res.body };
  }) as unknown as typeof fetch;
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

const body = {
  vehicles: [
    { _id: 'a', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux', isActive: true, createdAt: 'x', compatibleProducts: [1, 2] },
    { _id: 'b', make: 'Toyota', model: 'Camry', slug: 'toyota-camry', image: { url: '/c.jpg' } },
    { _id: 'c', make: 'Toyota', model: 'Draft', slug: 'toyota-draft', isActive: false },
    { _id: 'd', make: 'Toyota', model: 'NoSlug' },
    { _id: 'e', make: 'Mahindra', model: 'Thar', slug: 'mahindra-thar' },
  ],
};

describe('getActiveVehicles', () => {
  it('returns trimmed, active tiles with the same image fallback as the client', async () => {
    mockFetch({ body });
    const tiles = await getActiveVehicles();
    expect(tiles!.map((t) => t.slug)).toEqual(['toyota-hilux', 'toyota-camry', 'mahindra-thar']);
    expect(tiles![0]).toEqual({
      _id: 'a', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux',
      image: { url: '/images/vehicles/hilux.jpg', alt: 'Toyota Hilux' },
    });
    expect(tiles![2]).not.toHaveProperty('image');
  });

  it.each([
    ['a 5xx', { ok: false, body: {} }],
    ['a body with no list', { body: { success: false } }],
    ['a network error', new Error('ECONNRESET')],
  ])('returns null — never throws, never [] — on %s', async (_l, res) => {
    mockFetch(res as never);
    await expect(getActiveVehicles()).resolves.toBeNull();
  });
});

describe('getVehiclesForMake', () => {
  it('matches the make case-insensitively and sorts models A–Z', async () => {
    mockFetch({ body });
    expect((await getVehiclesForMake('toyota'))!.map((v) => v.model)).toEqual(['Camry', 'Hilux']);
  });

  it('passes "could not tell" through as null', async () => {
    mockFetch({ ok: false });
    await expect(getVehiclesForMake('toyota')).resolves.toBeNull();
  });
});
