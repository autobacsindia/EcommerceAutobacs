/**
 * Product JSON-LD for /products/[slug].
 *
 * Moved out of the page so it can be tested. The price, stock, rating and
 * priceValidUntil rules are unchanged from the page; what is added on top:
 *  - seller → the site-wide store (`#organization`), not a second inline copy;
 *  - hasMerchantReturnPolicy → the site-wide policy (`/returns#policy`);
 *  - a StrikethroughPrice from `originalPrice`, only when the page itself shows
 *    that M.R.P. struck through (same rule as the buy box);
 *  - isAccessoryOrSparePartFor from `compatibleVehicles` (make + model, no years);
 *  - category (the primary category, as in the breadcrumb);
 *  - sku falls back to the product id (the merchant's own code);
 *  - brand only when it has a real name, never an empty Brand.
 */

import { getStockStatus, isOutOfStock } from './stock';
import { primaryCategory } from './productBreadcrumbs';
import { ORGANISATION_REF, RETURN_POLICY_REF, absoluteUrl } from './jsonLd';
import { hasVehiclePath, vehiclePath } from './vehicleUrl';
import { decodeTextEntities } from './plainText';


export interface ProductJsonLdInput {
  product: any;
  siteUrl: string;
  /** The live festival offer for this product, when one applies (simple products). */
  offer?: { finalPrice: number } | null;
  /** The festival offer's end, when an offer applies. */
  offerEndsAt?: string | Date | null;
  /** Clock, for the "is the sale still on" check. */
  now?: Date;
}

function brandName(brand: unknown): string {
  const raw = typeof brand === 'string' ? brand : (brand as { name?: unknown } | null)?.name;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * The buy box strikes the M.R.P. through only while a simple product's
 * `originalPrice` is above its price and any timed sale is still running
 * (components/products/redesign/BuyBox.tsx `onSale`). Variable products price
 * per variant, so the page shows a range and no single struck price.
 */
export function strikethroughPrice(product: any, now: Date = new Date()): number | null {
  if (!product || product.productType === 'variable') return null;
  const original = Number(product.originalPrice);
  const price = Number(product.price);
  if (!Number.isFinite(original) || !Number.isFinite(price) || !(original > price)) return null;
  if (product.saleEndsAt) {
    const ends = new Date(product.saleEndsAt).getTime();
    if (Number.isFinite(ends) && ends <= now.getTime()) return null;
  }
  return original;
}

/** One Car per fitted vehicle with a make and model. Empty → omitted by the caller. */
export function fittedCars(vehicles: unknown, siteUrl: string) {
  if (!Array.isArray(vehicles)) return [];
  const seen = new Set<string>();
  const cars: Array<Record<string, unknown>> = [];
  for (const v of vehicles) {
    if (!v || typeof v !== 'object' || !hasVehiclePath(v as { make?: string; model?: string })) continue;
    const make = String((v as any).make).trim();
    const model = String((v as any).model).trim();
    const key = `${make}\u0000${model}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cars.push({
      '@type': 'Car',
      name: `${make} ${model}`,
      brand: { '@type': 'Brand', name: make },
      model,
      url: absoluteUrl(vehiclePath({ make, model }), siteUrl),
    });
  }
  return cars;
}

export function buildProductJsonLd({ product, siteUrl, offer, offerEndsAt, now = new Date() }: ProductJsonLdInput) {
  if (!product?.slug) return null;
  const url = `${siteUrl}/products/${product.slug}`;
  const brand = brandName(product.brand);
  const sku = (typeof product.sku === 'string' && product.sku.trim()) || (product._id ? String(product._id) : '');
  const category = primaryCategory(product)?.name;
  const cars = fittedCars(product.compatibleVehicles, siteUrl);
  const struck = strikethroughPrice(product, now);
  const price = offer ? offer.finalPrice : product.price;

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`, // Entity ID for deduplication
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    name: product.name,
    description: product.seo?.metaDescription || decodeTextEntities(product.shortDescription) || product.description || '',
    url, // Canonical URL (matches @id base)

    // Multiple images preferred by Google (≥ 1200px width)
    ...(product.images && product.images.length > 0 && {
      image: product.images
        .map((img: any) => (typeof img === 'string' ? img : img?.url))
        .filter(Boolean)
        .slice(0, 8), // Google recommends up to 8 images
    }),

    ...(sku && { sku }),
    ...(brand && { brand: { '@type': 'Brand', name: brand } }),
    ...(category && { category }),
    ...(cars.length > 0 && { isAccessoryOrSparePartFor: cars }),

    // Aggregate ratings (ONLY if real reviews exist and are displayed on page).
    // Field names match the Product schema: averageRating / totalReviews.
    ...(product.averageRating > 0 && product.totalReviews > 0 && {
      aggregateRating: {
        '@type': 'AggregateRating',
        ratingValue: product.averageRating,
        reviewCount: product.totalReviews,
        bestRating: 5,
        worstRating: 1,
      },
    }),

    offers: {
      '@type': 'Offer',
      priceCurrency: 'INR',
      price,
      // Only when the struck M.R.P. is above what we are actually charging.
      ...(struck !== null && struck > Number(price) && {
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          priceType: 'https://schema.org/StrikethroughPrice',
          price: struck,
          priceCurrency: 'INR',
        },
      }),
      availability: isOutOfStock(product)
        ? 'https://schema.org/OutOfStock'
        : getStockStatus(product) === 'backorder'
          ? 'https://schema.org/BackOrder'
          : 'https://schema.org/InStock',
      url,
      seller: ORGANISATION_REF,
      hasMerchantReturnPolicy: RETURN_POLICY_REF,
      itemCondition: 'https://schema.org/NewCondition', // Default for new products

      // Only include priceValidUntil for ACTUAL sales/discounts with end date
      ...(offer && offerEndsAt
        ? { priceValidUntil: new Date(offerEndsAt).toISOString().split('T')[0] }
        : !offer && product.originalPrice && product.originalPrice > product.price && product.offerEndDate && {
          priceValidUntil: new Date(product.offerEndDate).toISOString().split('T')[0],
        }),
    },
  };
}
