/**
 * JSON-LD (structured data) for the storefront — the one place it is built.
 *
 * How it fits together:
 *  - The root layout renders `siteJsonLd()` on EVERY page: the store
 *    (`#organization`), its return policy (`/returns#policy`) and the website
 *    (`#website`). That is the only place the company is defined.
 *  - Every page block points at those nodes by `@id` (seller, publisher,
 *    isPartOf, mainEntity …) and never repeats them, so Google sees one entity.
 *  - Every fact comes from a constant the visible site also reads (legal name,
 *    social links, support phone/email, return windows), so the page a shopper
 *    reads and what Google is told cannot drift apart.
 *
 * Autobacs India is online-only: no address, no opening hours, no LocalBusiness.
 */

import type { Metadata } from 'next';
import { BRAND_NAME, COMPANY_LEGAL_NAME, RETURN_WINDOW_DAYS, SOCIAL_LINKS } from './constants';
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY } from './contactInfo';
import { SITE_URL } from './siteUrl';

/**
 * Serialise structured data for a <script type="application/ld+json"> block.
 *
 * `<`, `>` and `&` are escaped as JSON unicode: without that, a value
 * containing `</script>` would terminate the tag and the rest would render as
 * page markup. The escapes are still valid JSON, so crawlers read them fine.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

// ── Site defaults (root layout metadata reads these too) ────────────────────

/** The home page's <title> — the root layout's default title. */
export const SITE_DEFAULT_TITLE = `${BRAND_NAME} | Premium Automotive Accessories`;
/** The home page's meta description — the root layout's default description. */
export const SITE_DEFAULT_DESCRIPTION =
  "Shop premium automotive accessories, body kits, and performance parts from India's trusted auto parts retailer";
/** The root layout's `%s | Autobacs India` title template, as a function. */
export const TITLE_SUFFIX = ` | ${BRAND_NAME}`;

// ── Site-wide nodes ──────────────────────────────────────────────────────────

/** Absolute URL on the canonical origin. `/` is the bare origin. */
export function absoluteUrl(path: string, siteUrl: string = SITE_URL): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!path || path === '/') return siteUrl;
  return `${siteUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

export const ORGANISATION_ID = `${SITE_URL}/#organization`;
export const WEBSITE_ID = `${SITE_URL}/#website`;
export const RETURN_POLICY_ID = `${SITE_URL}/returns#policy`;

/** `{ "@id": … }` references — what every page block uses instead of copies. */
export const ORGANISATION_REF = { '@id': ORGANISATION_ID } as const;
export const WEBSITE_REF = { '@id': WEBSITE_ID } as const;
export const RETURN_POLICY_REF = { '@id': RETURN_POLICY_ID } as const;

/** The company, as every page should describe it. One definition, no drift. */
export const ORGANISATION = {
  '@type': 'OnlineStore',
  '@id': ORGANISATION_ID,
  name: BRAND_NAME,
  legalName: COMPANY_LEGAL_NAME,
  url: `${SITE_URL}/`,
  logo: { '@type': 'ImageObject', url: `${SITE_URL}/images/autobacs-logo-v2.png` },
  image: `${SITE_URL}/og-image.jpg`,
  // Taken verbatim from the About page's own hero copy, so the structured data
  // and the page a visitor reads cannot say different things.
  description:
    'Premium automotive parts, custom builds, dealer supply and 42 fitment points across India, since 2015.',
  foundingDate: '2015',
  email: SUPPORT_EMAIL,
  telephone: SUPPORT_PHONE_DISPLAY,
  areaServed: { '@type': 'Country', name: 'India' },
  contactPoint: [
    {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      telephone: SUPPORT_PHONE_DISPLAY,
      email: SUPPORT_EMAIL,
      areaServed: 'IN',
      availableLanguage: ['English'],
    },
  ],
  sameAs: [SOCIAL_LINKS.facebook, SOCIAL_LINKS.instagram, SOCIAL_LINKS.youtube, SOCIAL_LINKS.linkedin],
  hasMerchantReturnPolicy: RETURN_POLICY_REF,
} as const;

/**
 * The returns page, as Google reads it. The change-of-mind window
 * (RETURN_WINDOW_DAYS) is the stricter of the two, so it is the one stated; a
 * fault on our side (RETURN_WINDOW_DAYS_OURS, longer) is free to return, which
 * `itemDefectReturnFees: FreeReturn` says. The change-of-mind pickup cost is the
 * real courier cost, not a fixed amount, so no fee amount is given.
 */
export const RETURN_POLICY = {
  '@type': 'MerchantReturnPolicy',
  '@id': RETURN_POLICY_ID,
  url: `${SITE_URL}/returns`,
  applicableCountry: 'IN',
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
  merchantReturnDays: RETURN_WINDOW_DAYS,
  returnMethod: 'https://schema.org/ReturnByMail',
  refundType: 'https://schema.org/FullRefund',
  itemDefectReturnFees: 'https://schema.org/FreeReturn',
  customerRemorseReturnFees: 'https://schema.org/ReturnShippingFees',
} as const;

export const WEBSITE = {
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  url: `${SITE_URL}/`,
  name: BRAND_NAME,
  inLanguage: 'en-IN',
  publisher: ORGANISATION_REF,
} as const;

/** The site-wide block: rendered once, by the root layout, on every page. */
export function siteJsonLd() {
  return { '@context': 'https://schema.org', '@graph': [ORGANISATION, RETURN_POLICY, WEBSITE] };
}

// ── Page helpers ─────────────────────────────────────────────────────────────

/**
 * The page's real <title> text from its resolved metadata title: a plain string
 * gets the root layout's " | Autobacs India" suffix (exactly as Next applies the
 * template), `{ absolute }` is used as is.
 */
export function titleText(title: Metadata['title'] | string | { absolute: string } | undefined): string {
  if (!title) return SITE_DEFAULT_TITLE;
  if (typeof title === 'string') return `${title}${TITLE_SUFFIX}`;
  if ('absolute' in title && title.absolute) return title.absolute;
  if ('default' in title && title.default) return title.default;
  return SITE_DEFAULT_TITLE;
}

/** name + description for a page block, from the page's own resolved Metadata. */
export function pageText(metadata: Pick<Metadata, 'title' | 'description'>): { name: string; description?: string } {
  const description = typeof metadata.description === 'string' ? metadata.description.trim() : '';
  return { name: titleText(metadata.title), ...(description ? { description } : {}) };
}

export interface Crumb {
  name: string;
  /** Site-relative or absolute. Omit on the current page only when it has no URL. */
  path?: string;
}

export function breadcrumbList(pageUrl: string, crumbs: Crumb[]) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${pageUrl}#breadcrumb`,
    itemListElement: crumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      ...(crumb.path !== undefined ? { item: absoluteUrl(crumb.path) } : {}),
    })),
  };
}

export interface ListEntry {
  /** Site-relative or absolute. */
  path: string;
  name?: string;
}

/**
 * An ItemList of links. `offset` is the number of items on earlier pages, so
 * page 2 of a 12-per-page listing starts at position 13. `total` is the live
 * count across all pages (numberOfItems); it defaults to this page's length.
 */
export function itemList(
  pageUrl: string,
  entries: ListEntry[],
  opts: { name?: string; offset?: number; total?: number; unordered?: boolean } = {},
) {
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const total = Number.isFinite(opts.total) && (opts.total as number) >= entries.length ? opts.total : entries.length;
  return {
    '@type': 'ItemList',
    '@id': `${pageUrl}#itemlist`,
    ...(opts.name ? { name: opts.name } : {}),
    numberOfItems: total,
    ...(opts.unordered ? { itemListOrder: 'https://schema.org/ItemListUnordered' } : {}),
    itemListElement: entries.map((entry, index) => ({
      '@type': 'ListItem',
      position: offset + index + 1,
      ...(entry.name ? { name: entry.name } : {}),
      url: absoluteUrl(entry.path),
    })),
  };
}

/**
 * A page node (WebPage, CollectionPage, AboutPage, ContactPage …) tied to the
 * site graph. Pass `breadcrumb`/`mainEntity`/`about` when the page has them.
 */
export function webPage(
  type: string,
  pageUrl: string,
  text: { name: string; description?: string },
  extra: Record<string, unknown> = {},
) {
  return {
    '@type': type,
    '@id': `${pageUrl}#webpage`,
    url: pageUrl,
    ...text,
    inLanguage: 'en-IN',
    isPartOf: WEBSITE_REF,
    ...extra,
  };
}

/** Wrap page nodes in one `@graph` block. */
export function graph(...nodes: Array<Record<string, unknown> | null | undefined | false>) {
  return { '@context': 'https://schema.org', '@graph': nodes.filter(Boolean) };
}

/**
 * A listing's position offset from the API's pagination: earlier pages are full,
 * so it is (page − 1) × page size. The page size is this page's length while there
 * is a next page; on the last page the offset is what precedes it in the total.
 */
export function listOffset(
  page: number,
  pageLength: number,
  pagination: { total?: number; hasNext?: boolean; pageSize?: number } = {},
): number {
  const p = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  if (p === 1) return 0;
  if (pagination.pageSize && pagination.pageSize > 0) return (p - 1) * pagination.pageSize;
  if (pagination.hasNext === false && typeof pagination.total === 'number') {
    return Math.max(0, pagination.total - pageLength);
  }
  return (p - 1) * pageLength;
}

/** Product URL from a listing card. Null when the card has no slug. */
export function productPath(product: { slug?: unknown }): string | null {
  return typeof product.slug === 'string' && product.slug.trim() ? `/products/${product.slug.trim()}` : null;
}

// ── Vehicle listing (/vehicles/<make>/<model>[/page/<n>]) ────────────────────

export interface VehicleListingJsonLdInput {
  make: string;
  model: string;
  /** 1-based listing page. */
  page: number;
  pageSize: number;
  /** The products shown on THIS page, in display order. */
  products: Array<{ slug?: unknown; name?: unknown }>;
  /** Live total across all pages ("of 182"). */
  total?: number;
  /** The page's own resolved metadata (title/description). */
  text: { name: string; description?: string };
  /** Site-relative path of this page (lib/vehicleUrl vehiclePath). */
  pagePath: string;
  /** Site-relative path of page 1 — the vehicle's own URL. */
  vehiclePathname: string;
  makePathname: string;
}

/**
 * Car + CollectionPage + ItemList (this page's products, positions continuing
 * across pages) + BreadcrumbList. The Car has make and model only: the vehicle
 * data holds no year range, so none is invented.
 */
export function vehicleListingJsonLd(input: VehicleListingJsonLdInput) {
  const pageUrl = absoluteUrl(input.pagePath);
  const vehicleUrl = absoluteUrl(input.vehiclePathname);
  const name = `${input.make} ${input.model}`;
  const entries = input.products
    .map((p) => {
      const path = productPath(p);
      return path ? { path } : null;
    })
    .filter((e): e is ListEntry => e !== null);
  const page = Number.isFinite(input.page) && input.page > 1 ? Math.floor(input.page) : 1;

  return graph(
    {
      '@type': 'Car',
      '@id': `${vehicleUrl}#vehicle`,
      name,
      brand: { '@type': 'Brand', name: input.make },
      model: input.model,
      url: vehicleUrl,
    },
    webPage('CollectionPage', pageUrl, input.text, {
      about: { '@id': `${vehicleUrl}#vehicle` },
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      ...(entries.length > 0 ? { mainEntity: { '@id': `${pageUrl}#itemlist` } } : {}),
    }),
    entries.length > 0 &&
      itemList(pageUrl, entries, {
        name: `${name} parts & accessories`,
        offset: (page - 1) * input.pageSize,
        total: input.total,
        unordered: true,
      }),
    breadcrumbList(pageUrl, [
      { name: 'Home', path: '/' },
      { name: 'Shop by vehicle', path: '/vehicles' },
      { name: input.make, path: input.makePathname },
      { name, path: input.vehiclePathname },
      ...(page > 1 ? [{ name: `Page ${page}`, path: input.pagePath }] : []),
    ]),
  );
}

// ── Hub pages ────────────────────────────────────────────────────────────────

/** Home: a WebPage about the store. No breadcrumb on the home page. */
export function homeJsonLd() {
  const pageUrl = `${SITE_URL}/`;
  return graph(
    webPage('WebPage', pageUrl, { name: SITE_DEFAULT_TITLE, description: SITE_DEFAULT_DESCRIPTION }, {
      '@id': `${SITE_URL}/#webpage`,
      about: ORGANISATION_REF,
      primaryImageOfPage: { '@type': 'ImageObject', url: `${SITE_URL}/og-image.jpg`, width: 1200, height: 630 },
    }),
  );
}

/**
 * A simple hub (About, Contact): the page node + a two-step breadcrumb, with
 * mainEntity/about pointing at the store.
 */
export function companyPageJsonLd(type: 'AboutPage' | 'ContactPage', path: string, crumb: string, text: { name: string; description?: string }) {
  const pageUrl = absoluteUrl(path);
  return graph(
    webPage(type, pageUrl, text, {
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      mainEntity: ORGANISATION_REF,
      about: ORGANISATION_REF,
    }),
    breadcrumbList(pageUrl, [{ name: 'Home', path: '/' }, { name: crumb, path }]),
  );
}

/**
 * A hub that lists links (categories, brands, makes, products): CollectionPage
 * + ItemList + BreadcrumbList. The list is omitted (never faked) when the data
 * could not be loaded.
 */
export function collectionHubJsonLd(opts: {
  path: string;
  crumb: string;
  text: { name: string; description?: string };
  entries: ListEntry[] | null;
  listName: string;
  offset?: number;
  total?: number;
}) {
  const pageUrl = absoluteUrl(opts.path);
  const hasList = !!opts.entries && opts.entries.length > 0;
  return graph(
    webPage('CollectionPage', pageUrl, opts.text, {
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      ...(hasList ? { mainEntity: { '@id': `${pageUrl}#itemlist` } } : {}),
    }),
    hasList && itemList(pageUrl, opts.entries!, { name: opts.listName, offset: opts.offset, total: opts.total }),
    breadcrumbList(pageUrl, [{ name: 'Home', path: '/' }, { name: opts.crumb, path: opts.path }]),
  );
}

/** Blog index: CollectionPage + Blog listing the posts on this page. */
export function blogIndexJsonLd(text: { name: string; description?: string }, posts: Array<{ title?: string; slug?: string }> | null) {
  const pageUrl = absoluteUrl('/blog');
  const blogPost = (posts ?? [])
    .filter((p) => typeof p?.slug === 'string' && p.slug.trim() && typeof p.title === 'string' && p.title.trim())
    .map((p) => {
      const url = absoluteUrl(`/blog/${p.slug!.trim()}`);
      return { '@type': 'BlogPosting', '@id': `${url}#article`, headline: p.title!.trim(), url };
    });
  return graph(
    webPage('CollectionPage', pageUrl, text, {
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      mainEntity: { '@id': `${pageUrl}#blog` },
    }),
    {
      '@type': 'Blog',
      '@id': `${pageUrl}#blog`,
      url: pageUrl,
      name: `${BRAND_NAME} Blog`,
      ...(text.description ? { description: text.description } : {}),
      inLanguage: 'en-IN',
      publisher: ORGANISATION_REF,
      ...(blogPost.length > 0 ? { blogPost } : {}),
    },
    breadcrumbList(pageUrl, [{ name: 'Home', path: '/' }, { name: 'Blog', path: '/blog' }]),
  );
}
