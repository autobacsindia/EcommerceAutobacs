/**
 * @jest-environment node
 */

/**
 * /model/<slug>/page/<n> — retired 2026-12-10. A vehicle keeps its page number
 * at /vehicles/<make>/<model>/page/<n> (that route 404s past the end in the same
 * hop); page 1 and junk numbers go to the unpaged URL; dead slugs follow the
 * /model/<slug> rules.
 */

const permanentRedirect = jest.fn((to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); });
jest.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  permanentRedirect: (to: string) => permanentRedirect(to),
}));

const lookupVehicle = jest.fn();
jest.mock('@/lib/vehicleMetadata', () => ({ lookupVehicle: (s: string) => lookupVehicle(s) }));
const resolveLegacyTarget = jest.fn();
jest.mock('@/lib/legacyTargetServer', () => ({
  resolveLegacyTarget: (s: string, k: string) => resolveLegacyTarget(s, k),
}));

import Page from './page';

const props = (slug: string, page: string) => ({ params: Promise.resolve({ slug, page }) });

beforeEach(() => {
  jest.clearAllMocks();
  lookupVehicle.mockResolvedValue({ status: 'found', vehicle: { slug: 'toyota-hilux', make: 'Toyota', model: 'Hilux' } });
});

describe('/model/[slug]/page/[page] → /vehicles', () => {
  it('keeps the page number', async () => {
    await expect(Page(props('toyota-hilux', '9'))).rejects.toThrow('NEXT_REDIRECT /vehicles/Toyota/Hilux/page/9');
  });

  it.each(['1', '0', '-3', 'abc'])('page %s goes to the unpaged vehicle URL in one hop', async (p) => {
    await expect(Page(props('toyota-hilux', p))).rejects.toThrow(/^NEXT_REDIRECT \/vehicles\/Toyota\/Hilux$/);
  });

  it('a dead slug goes where /model/<slug> sends it, page number dropped', async () => {
    lookupVehicle.mockResolvedValue({ status: 'missing' });
    resolveLegacyTarget.mockResolvedValue(null);
    await expect(Page(props('summer-sale-2019', '4'))).rejects.toThrow(/^NEXT_REDIRECT \/vehicles$/);
  });

  it('a FAILED lookup is a retryable error, never a permanent redirect', async () => {
    lookupVehicle.mockResolvedValue({ status: 'error' });
    await expect(Page(props('toyota-hilux', '2'))).rejects.toThrow('Vehicle lookup failed');
    expect(permanentRedirect).not.toHaveBeenCalled();
  });
});
