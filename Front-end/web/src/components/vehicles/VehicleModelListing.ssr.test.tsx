/**
 * @jest-environment node
 */

/**
 * The /model/<slug> server HTML must carry real products.
 *
 * The listing is a client component that read useSearchParams() and fetched on
 * mount, so the HTML a crawler got said "Loading products..." with zero
 * /products/ links (measured live 2026-12-02). The route now passes a seed; these
 * render on the server exactly as Next does and assert what ends up in the HTML.
 */

import { renderToString } from 'react-dom/server';
import VehicleModelListing from './VehicleModelListing';
import { productUrl } from '@/lib/types';

let suspendSearchParams = false;
const never = new Promise(() => {});
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => {
    // A statically rendered route cannot read the URL — Next suspends here, and
    // the HTML is whatever the Suspense fallback renders.
    if (suspendSearchParams) throw never;
    return new URLSearchParams();
  },
}));

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@/services/vehicleService', () => ({
  __esModule: true,
  VEHICLE_IMAGE_MAP: {},
  CROSS_RELATED_SLUG_MAP: {},
  getVehicleImageUrl: () => undefined,
  vehicleService: { getVehicleProducts: jest.fn() },
}));
jest.mock('@/hooks/useErrorHandler', () => ({ useErrorHandler: () => ({ handleError: jest.fn() }) }));
jest.mock('@/hooks/queries/useDeliveryEstimates', () => ({ useDeliveryEstimates: () => ({ estimates: null }) }));
jest.mock('@/hooks/queries/useCardFeeWaivers', () => ({ useCardFeeWaivers: () => ({ waivers: null }) }));
jest.mock('@/hooks/queries/useCampaignProductRates', () => ({ useCampaignProductRates: () => ({ data: null }) }));
jest.mock('@/hooks/queries/useCampaign', () => ({ useCampaignBadgeVisible: () => false }));
jest.mock('@/components/vehicles/VehicleImage', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/store/StorePageHeader', () => ({
  __esModule: true,
  default: ({ crumbs }: { crumbs: Array<{ label: string; href?: string }> }) => (
    <nav aria-label="crumbs">{crumbs.map((c) => (c.href ? <a key={c.label} href={c.href}>{c.label}</a> : <span key={c.label}>{c.label}</span>))}</nav>
  ),
}));
// The real card needs cart/auth/currency providers. It renders its link through
// productUrl(); so does this stand-in, so the hrefs asserted are the real shape.
jest.mock('@/components/products/redesign/StoreProductCard', () => {
  const { productUrl: url } = jest.requireActual('@/lib/types');
  return {
    __esModule: true,
    default: ({ product, priority }: { product: { name: string }; priority?: boolean }) => (
      <a href={url(product)} data-priority={priority ? 'yes' : 'no'}>{product.name}</a>
    ),
  };
});

const products = Array.from({ length: 12 }, (_, i) => ({
  _id: `p${i}`,
  name: `Hilux part ${i}`,
  slug: `hilux-part-${i}`,
  price: 1000 + i,
  images: [],
}));
const seed = { page: 1, products, total: 30 };

function productHrefs(html: string): string[] {
  return [...new Set([...html.matchAll(/href="(\/products\/[^"]+)"/g)].map((m) => m[1]))];
}

beforeEach(() => {
  suspendSearchParams = false;
});

describe('/model/<slug> first-row photos', () => {
  /**
   * A card without `priority` gets a lazy photo that EnhancedImage keeps at
   * opacity-0 until React has hydrated. On the first row that meant a slow phone
   * showed the grid with no pictures until every script had run (4.1–5.0 s on the
   * live site, 2026-12-08). /products and ProductGrid mark their first
   * GRID_PRIORITY_IMAGES cards; this listing builds its own grid and did not.
   */
  it('marks only the first row of cards as priority', () => {
    const html = renderToString(
      <VehicleModelListing slug="toyota-hilux-travo" pageNumber={1} initialData={seed as never} initialVehicle={{ make: 'Toyota' }} />,
    );
    const flags = [...html.matchAll(/data-priority="(yes|no)"/g)].map((m) => m[1]);
    expect(flags).toHaveLength(12);
    expect(flags.slice(0, 4)).toEqual(['yes', 'yes', 'yes', 'yes']);
    expect(flags.slice(4).every((f) => f === 'no')).toBe(true);
  });
});

describe('/model/<slug> server HTML', () => {
  it('renders the seeded products as /products/ links, not "Loading products..."', () => {
    const html = renderToString(
      <VehicleModelListing slug="toyota-hilux-travo" pageNumber={1} initialData={seed as never} initialVehicle={{ make: 'Toyota' }} />,
    );
    expect(productHrefs(html)).toHaveLength(12);
    expect(productHrefs(html)[0]).toBe(productUrl(products[0] as never));
    expect(html).not.toContain('Loading products');
    expect(html).toContain('of <!-- -->30<!-- --> product');
    // Pagination is in the HTML too, so pages 2..n have a crawl path.
    expect(html).toContain('href="/model/toyota-hilux-travo/page/2"');
    // The make breadcrumb comes from the server's own vehicle lookup.
    expect(html).toContain('href="/vehicles/Toyota"');
  });

  it('still renders the products when the route is static and useSearchParams suspends', () => {
    suspendSearchParams = true;
    const html = renderToString(
      <VehicleModelListing slug="toyota-hilux-travo" pageNumber={1} initialData={seed as never} />,
    );
    expect(productHrefs(html)).toHaveLength(12);
  });

  it('shows the skeleton — never a blank page — when the server fetch failed', () => {
    const html = renderToString(<VehicleModelListing slug="toyota-hilux-travo" pageNumber={1} initialData={null} />);
    expect(productHrefs(html)).toHaveLength(0);
    expect(html).toContain('Loading products');
    expect(html).toContain('animate-pulse');
  });

  it('does not apply a seed to a different page number', () => {
    const html = renderToString(
      <VehicleModelListing slug="toyota-hilux-travo" pageNumber={2} initialData={seed as never} />,
    );
    expect(productHrefs(html)).toHaveLength(0);
  });
});
