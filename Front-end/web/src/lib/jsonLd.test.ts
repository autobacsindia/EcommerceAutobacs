import {
  ORGANISATION,
  ORGANISATION_ID,
  RETURN_POLICY,
  SITE_DEFAULT_TITLE,
  WEBSITE_ID,
  blogIndexJsonLd,
  collectionHubJsonLd,
  companyPageJsonLd,
  homeJsonLd,
  itemList,
  listOffset,
  pageText,
  serializeJsonLd,
  siteJsonLd,
  titleText,
  vehicleListingJsonLd,
} from './jsonLd';
import { COMPANY_LEGAL_NAME, RETURN_WINDOW_DAYS, SOCIAL_LINKS } from './constants';
import { SUPPORT_EMAIL } from './contactInfo';
import { SITE_URL } from './siteUrl';

/** Every node in any JSON-LD block, nested ones included. */
function nodes(data: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      out.push(v as Record<string, unknown>);
      Object.values(v).forEach(walk);
    }
  };
  walk(data);
  return out;
}

const ORG_TYPES = new Set(['Organization', 'OnlineStore', 'LocalBusiness', 'AutoPartsStore', 'Store']);
const orgDefinitions = (data: unknown) => nodes(data).filter((n) => ORG_TYPES.has(String(n['@type'])));

describe('site-wide graph', () => {
  const site = siteJsonLd();

  it('defines the store, the return policy and the website, nothing else', () => {
    expect(site['@graph'].map((n) => n['@type'])).toEqual(['OnlineStore', 'MerchantReturnPolicy', 'WebSite']);
    expect(orgDefinitions(site)).toHaveLength(1);
  });

  it('takes every fact from the constants', () => {
    expect(ORGANISATION.legalName).toBe(COMPANY_LEGAL_NAME);
    expect(ORGANISATION.legalName).toBe('Roavion Automotive Private Limited');
    expect([...ORGANISATION.sameAs].sort()).toEqual(Object.values(SOCIAL_LINKS).sort());
    expect(ORGANISATION.email).toBe(SUPPORT_EMAIL);
    expect(RETURN_POLICY.merchantReturnDays).toBe(RETURN_WINDOW_DAYS);
    expect(ORGANISATION['@id']).toBe(`${SITE_URL}/#organization`);
  });

  it('is online-only: no address, no hours', () => {
    const json = JSON.stringify(site);
    expect(json).not.toMatch(/PostalAddress|openingHours|LocalBusiness|"address"/);
  });
});

describe('page blocks reference the store, never redefine it', () => {
  const text = { name: 'X | Autobacs India', description: 'd' };
  const blocks = {
    home: homeJsonLd(),
    about: companyPageJsonLd('AboutPage', '/about-us', 'About Us', text),
    contact: companyPageJsonLd('ContactPage', '/contact', 'Contact Us', text),
    hub: collectionHubJsonLd({ path: '/brands', crumb: 'Brands', text, entries: [{ name: 'A', path: '/brands/a' }], listName: 'L' }),
    blog: blogIndexJsonLd(text, [{ title: 'Post', slug: 'post' }]),
  };

  it.each(Object.entries(blocks))('%s has no Organization definition', (_name, block) => {
    expect(orgDefinitions(block)).toHaveLength(0);
  });

  it('exactly one Organization definition across the site graph plus any page block', () => {
    for (const block of Object.values(blocks)) {
      expect(orgDefinitions([siteJsonLd(), block])).toHaveLength(1);
    }
  });

  it('about and contact point mainEntity at #organization', () => {
    const page = (blocks.about['@graph'][0] as Record<string, unknown>);
    expect(page.mainEntity).toEqual({ '@id': ORGANISATION_ID });
    expect(page.isPartOf).toEqual({ '@id': WEBSITE_ID });
    expect((blocks.contact['@graph'][0] as Record<string, unknown>)['@type']).toBe('ContactPage');
  });

  it('blog lists posts with the same @id the post page uses, and the store as publisher', () => {
    const blog = blocks.blog['@graph'][1] as Record<string, any>;
    expect(blog.publisher).toEqual({ '@id': ORGANISATION_ID });
    expect(blog.blogPost[0]).toEqual({ '@type': 'BlogPosting', '@id': `${SITE_URL}/blog/post#article`, headline: 'Post', url: `${SITE_URL}/blog/post` });
  });

  it('a hub with no data publishes no ItemList', () => {
    const hub = collectionHubJsonLd({ path: '/brands', crumb: 'Brands', text, entries: null, listName: 'L' });
    expect(hub['@graph'].map((n: any) => n['@type'])).toEqual(['CollectionPage', 'BreadcrumbList']);
    expect(hub['@graph'][0]).not.toHaveProperty('mainEntity');
  });
});

describe('itemList positions', () => {
  it('continues positions on page 2', () => {
    const list = itemList('u', [{ path: '/products/a' }, { path: '/products/b' }], { offset: listOffset(2, 2, { pageSize: 12 }), total: 182 });
    expect(list.itemListElement.map((e) => e.position)).toEqual([13, 14]);
    expect(list.numberOfItems).toBe(182);
  });

  it('listOffset reads the page size from a full page, or the total on the last page', () => {
    expect(listOffset(1, 20)).toBe(0);
    expect(listOffset(2, 20, { hasNext: true, total: 998 })).toBe(20);
    expect(listOffset(50, 18, { hasNext: false, total: 998 })).toBe(980);
    expect(listOffset(3, 20, { pageSize: 20 })).toBe(40);
  });

  it('never claims fewer items than it lists', () => {
    expect(itemList('u', [{ path: '/a' }, { path: '/b' }], { total: 1 }).numberOfItems).toBe(2);
  });
});

describe('vehicle listing', () => {
  const input = {
    make: 'Toyota',
    model: 'Hilux',
    page: 2,
    pageSize: 12,
    products: [{ slug: 'front-bumper' }, { slug: '' }, { slug: 'roll-bar' }],
    total: 182,
    text: { name: 'Toyota Hilux Accessories – Page 2 | Autobacs India', description: 'd' },
    pagePath: '/vehicles/Toyota/Hilux/page/2',
    vehiclePathname: '/vehicles/Toyota/Hilux',
    makePathname: '/vehicles/Toyota',
  };

  it('is Car + CollectionPage + ItemList + BreadcrumbList, page 2 starting at 13', () => {
    const ld = vehicleListingJsonLd(input);
    const [car, page, list, crumbs] = ld['@graph'] as any[];
    expect([car, page, list, crumbs].map((n) => n['@type'])).toEqual(['Car', 'CollectionPage', 'ItemList', 'BreadcrumbList']);
    expect(car).toEqual({
      '@type': 'Car',
      '@id': `${SITE_URL}/vehicles/Toyota/Hilux#vehicle`,
      name: 'Toyota Hilux',
      brand: { '@type': 'Brand', name: 'Toyota' },
      model: 'Hilux',
      url: `${SITE_URL}/vehicles/Toyota/Hilux`,
    });
    expect(list.itemListElement.map((e: any) => [e.position, e.url])).toEqual([
      [13, `${SITE_URL}/products/front-bumper`],
      [14, `${SITE_URL}/products/roll-bar`],
    ]);
    expect(list.numberOfItems).toBe(182);
    expect(crumbs.itemListElement.map((c: any) => c.name)).toEqual(['Home', 'Shop by vehicle', 'Toyota', 'Toyota Hilux', 'Page 2']);
    expect(JSON.stringify(ld)).not.toMatch(/vehicleModelDate|\b(19|20)\d\d\b/);
  });

  it('drops the ItemList when the page has no products', () => {
    const ld = vehicleListingJsonLd({ ...input, products: [] });
    expect(ld['@graph'].map((n: any) => n['@type'])).toEqual(['Car', 'CollectionPage', 'BreadcrumbList']);
  });
});

describe('titles match the resolved metadata', () => {
  it('applies the root title template to plain titles only', () => {
    expect(titleText('Brands')).toBe('Brands | Autobacs India');
    expect(titleText({ absolute: 'Custom title' })).toBe('Custom title');
    expect(titleText(undefined)).toBe(SITE_DEFAULT_TITLE);
    expect(pageText({ title: 'Blog', description: ' Tips ' })).toEqual({ name: 'Blog | Autobacs India', description: 'Tips' });
  });
});

describe('serializeJsonLd', () => {
  it('cannot be closed early by a value', () => {
    expect(serializeJsonLd({ name: '</script><b>' })).not.toContain('</script>');
  });
});
