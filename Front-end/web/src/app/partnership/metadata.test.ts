/**
 * @jest-environment node
 */
/** /partnership metadata comes from the config-driven SEO system with a complete fallback. */
import { SITE_URL } from '@/lib/siteUrl';
import { generateMetadata } from './page';

jest.mock('./PartnershipForm', () => ({ __esModule: true, default: () => null }));

const realFetch = global.fetch;
afterAll(() => { global.fetch = realFetch; });

describe('/partnership metadata', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
  });

  it('canonicalises to /partnership and is indexable', async () => {
    const meta = await generateMetadata();
    expect(meta.alternates?.canonical).toBe(`${SITE_URL}/partnership`);
    expect(meta.robots).toBeUndefined();
    expect(String(meta.title)).toMatch(/partner/i);
    expect(meta.description).toMatch(/garage|dealer|partner/i);
  });
});
