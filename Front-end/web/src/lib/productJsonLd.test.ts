import { buildProductJsonLd, fittedCars, strikethroughPrice } from './productJsonLd';
import { ORGANISATION_ID, RETURN_POLICY_ID } from './jsonLd';

const SITE = 'https://www.autobacsindia.com';
const NOW = new Date('2026-12-11T00:00:00Z');

const base = {
  _id: '6a54ec06cdf15c30986a3573',
  slug: 'profender-thunder-kit',
  name: 'Profender Thunder Kit',
  price: 283000,
  stock: 'in',
  productType: 'simple',
  averageRating: 0,
  totalReviews: 0,
  categories: [{ name: 'Suspension', slug: 'suspension' }],
};

const build = (over: Record<string, unknown> = {}, opts: Partial<Parameters<typeof buildProductJsonLd>[0]> = {}) =>
  buildProductJsonLd({ product: { ...base, ...over }, siteUrl: SITE, now: NOW, ...opts }) as any;

describe('buildProductJsonLd', () => {
  it('returns null without a slug', () => {
    expect(buildProductJsonLd({ product: { ...base, slug: '' }, siteUrl: SITE })).toBeNull();
  });

  it('shows no HTML entities in a description built from the short description', () => {
    expect(build({ shortDescription: 'HyCross &amp; Invicto' }).description).toBe('HyCross & Invicto');
  });

  it('points seller and return policy at the site-wide graph', () => {
    const ld = build();
    expect(ld.offers.seller).toEqual({ '@id': ORGANISATION_ID });
    expect(ld.offers.hasMerchantReturnPolicy).toEqual({ '@id': RETURN_POLICY_ID });
    expect(JSON.stringify(ld)).not.toContain('"Organization"');
  });

  it.each([[undefined], [null], [''], ['   '], [{ name: '' }], [{}]])('omits brand entirely when brand is %p', (brand) => {
    expect(build({ brand })).not.toHaveProperty('brand');
  });

  it('keeps a real brand, from a string or an object', () => {
    expect(build({ brand: 'Profender' }).brand).toEqual({ '@type': 'Brand', name: 'Profender' });
    expect(build({ brand: { name: ' Profender ' } }).brand).toEqual({ '@type': 'Brand', name: 'Profender' });
  });

  it('has no rating with 0 reviews, and one with real reviews', () => {
    expect(build({ averageRating: 4.5, totalReviews: 0 })).not.toHaveProperty('aggregateRating');
    expect(build({ averageRating: 0, totalReviews: 3 })).not.toHaveProperty('aggregateRating');
    expect(build({ averageRating: 4.6, totalReviews: 12 }).aggregateRating).toMatchObject({ ratingValue: 4.6, reviewCount: 12 });
  });

  it('adds a strikethrough price only when the original price is higher', () => {
    expect(build({ originalPrice: 292000 }).offers.priceSpecification).toEqual({
      '@type': 'UnitPriceSpecification',
      priceType: 'https://schema.org/StrikethroughPrice',
      price: 292000,
      priceCurrency: 'INR',
    });
    expect(build({ originalPrice: 283000 }).offers).not.toHaveProperty('priceSpecification');
    expect(build({ originalPrice: 200000 }).offers).not.toHaveProperty('priceSpecification');
    expect(build({}).offers).not.toHaveProperty('priceSpecification');
  });

  it('drops the strikethrough once a timed sale has ended, and on variable products', () => {
    expect(build({ originalPrice: 292000, saleEndsAt: '2026-12-01T00:00:00Z' }).offers).not.toHaveProperty('priceSpecification');
    expect(build({ originalPrice: 292000, saleEndsAt: '2026-12-31T00:00:00Z' }).offers.priceSpecification.price).toBe(292000);
    expect(build({ originalPrice: 292000, productType: 'variable' }).offers).not.toHaveProperty('priceSpecification');
  });

  it('keeps the festival offer price and its end date (unchanged rule)', () => {
    const ld = build({ originalPrice: 292000 }, { offer: { finalPrice: 270000 }, offerEndsAt: '2026-12-31T18:29:00Z' });
    expect(ld.offers.price).toBe(270000);
    expect(ld.offers.priceValidUntil).toBe('2026-12-31');
    expect(ld.offers.priceSpecification.price).toBe(292000);
  });

  it('keeps the stock mapping', () => {
    expect(build().offers.availability).toBe('https://schema.org/InStock');
    expect(build({ stock: 'out' }).offers.availability).toBe('https://schema.org/OutOfStock');
  });

  it('omits isAccessoryOrSparePartFor when compatibleVehicles is empty or missing', () => {
    expect(build({ compatibleVehicles: [] })).not.toHaveProperty('isAccessoryOrSparePartFor');
    expect(build()).not.toHaveProperty('isAccessoryOrSparePartFor');
    expect(build({ compatibleVehicles: ['6a5…id-only'] })).not.toHaveProperty('isAccessoryOrSparePartFor');
  });

  it('lists one Car per fitted vehicle, no years', () => {
    const ld = build({ compatibleVehicles: [{ make: 'Toyota', model: 'Hilux' }, { make: 'Land Rover', model: 'Defender' }] });
    expect(ld.isAccessoryOrSparePartFor).toEqual([
      { '@type': 'Car', name: 'Toyota Hilux', brand: { '@type': 'Brand', name: 'Toyota' }, model: 'Hilux', url: `${SITE}/vehicles/Toyota/Hilux` },
      { '@type': 'Car', name: 'Land Rover Defender', brand: { '@type': 'Brand', name: 'Land Rover' }, model: 'Defender', url: `${SITE}/vehicles/Land%20Rover/Defender` },
    ]);
    expect(JSON.stringify(ld)).not.toMatch(/vehicleModelDate/);
  });

  it('uses the primary category and falls back to the id for sku', () => {
    const ld = build();
    expect(ld.category).toBe('Suspension');
    expect(ld.sku).toBe('6a54ec06cdf15c30986a3573');
    expect(build({ sku: 'PF-100' }).sku).toBe('PF-100');
    expect(build({ categories: [] })).not.toHaveProperty('category');
  });
});

describe('helpers', () => {
  it('strikethroughPrice ignores junk', () => {
    expect(strikethroughPrice({ price: 'x', originalPrice: 5 }, NOW)).toBeNull();
    expect(strikethroughPrice(null, NOW)).toBeNull();
  });

  it('fittedCars de-duplicates', () => {
    expect(fittedCars([{ make: 'Toyota', model: 'Hilux' }, { make: 'toyota', model: 'hilux' }], SITE)).toHaveLength(1);
  });
});
