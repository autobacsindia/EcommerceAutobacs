/**
 * @jest-environment node
 */

/**
 * /model/<slug> — retired 2026-12-10. Every request is ONE permanent redirect:
 * a vehicle → its canonical /vehicles/<make>/<model>; an old WooCommerce tag
 * archive → the vehicle/product it names (already a /vehicles URL, so no second
 * hop); anything else → /vehicles. A FAILED lookup must never become a permanent
 * redirect away from a real vehicle.
 */

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
const permanentRedirect = jest.fn((to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); });
jest.mock('next/navigation', () => ({
  notFound: () => notFound(),
  permanentRedirect: (to: string) => permanentRedirect(to),
}));

const lookupVehicle = jest.fn();
jest.mock('@/lib/vehicleMetadata', () => ({ lookupVehicle: (s: string) => lookupVehicle(s) }));
const resolveLegacyTarget = jest.fn();
jest.mock('@/lib/legacyTargetServer', () => ({
  resolveLegacyTarget: (s: string, k: string) => resolveLegacyTarget(s, k),
}));

import Page from './page';

const props = (slug: string) => ({ params: Promise.resolve({ slug }) });

beforeEach(() => jest.clearAllMocks());

describe('/model/[slug] → /vehicles', () => {
  it.each([
    [{ make: 'Toyota', model: 'Hilux Travo' }, '/vehicles/Toyota/Hilux%20Travo'],
    [{ make: 'Land Rover', model: 'Defender' }, '/vehicles/Land%20Rover/Defender'],
    [{ make: 'Mitsubishi', model: 'Pajero SFX / GLX' }, '/vehicles/Mitsubishi/Pajero%20SFX%20%2F%20GLX'],
    [{ make: 'Mercedes-Benz', model: 'G-Class' }, '/vehicles/Mercedes-Benz/G-Class'],
  ])('a vehicle %j → %s', async (vehicle, to) => {
    lookupVehicle.mockResolvedValue({ status: 'found', vehicle: { slug: 'x', ...vehicle } });
    await expect(Page(props('x'))).rejects.toThrow(`NEXT_REDIRECT ${to}`);
    expect(permanentRedirect).toHaveBeenCalledTimes(1);
    expect(resolveLegacyTarget).not.toHaveBeenCalled();
  });

  it('an old tag archive goes straight to the vehicle page it names (one hop)', async () => {
    lookupVehicle.mockResolvedValue({ status: 'missing' });
    resolveLegacyTarget.mockResolvedValue('/vehicles/Toyota/Hilux');
    await expect(Page(props('hilux-led-lights'))).rejects.toThrow('NEXT_REDIRECT /vehicles/Toyota/Hilux');
    expect(resolveLegacyTarget).toHaveBeenCalledWith('hilux-led-lights', 'model');
  });

  it('an old tag archive naming a product goes to that product', async () => {
    lookupVehicle.mockResolvedValue({ status: 'missing' });
    resolveLegacyTarget.mockResolvedValue('/products/universal-led-fog-lamp');
    await expect(Page(props('universal-led-fog-lamp-2'))).rejects.toThrow('NEXT_REDIRECT /products/universal-led-fog-lamp');
  });

  it('a slug with no vehicles page goes to /vehicles — not a 404, not a chain', async () => {
    lookupVehicle.mockResolvedValue({ status: 'missing' });
    resolveLegacyTarget.mockResolvedValue(null);
    await expect(Page(props('summer-sale-2019'))).rejects.toThrow('NEXT_REDIRECT /vehicles');
    expect(notFound).not.toHaveBeenCalled();
  });

  it('never redirects back into /model (no loop, no chain)', async () => {
    lookupVehicle.mockResolvedValue({ status: 'missing' });
    resolveLegacyTarget.mockResolvedValue('/model/toyota-hilux');
    await expect(Page(props('hilux-tag'))).rejects.toThrow(/^NEXT_REDIRECT \/vehicles$/);
  });

  it('a vehicle record without make/model goes to /vehicles rather than a broken URL', async () => {
    lookupVehicle.mockResolvedValue({ status: 'found', vehicle: { slug: 'odd' } });
    await expect(Page(props('odd'))).rejects.toThrow(/^NEXT_REDIRECT \/vehicles$/);
  });

  it('a FAILED lookup is a retryable error — never a permanent redirect or a 404', async () => {
    lookupVehicle.mockResolvedValue({ status: 'error' });
    await expect(Page(props('toyota-hilux'))).rejects.toThrow('Vehicle lookup failed');
    expect(permanentRedirect).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
    expect(resolveLegacyTarget).not.toHaveBeenCalled();
  });
});
