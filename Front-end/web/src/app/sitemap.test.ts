/**
 * Sitemap contract.
 *
 * Two production failures motivate this file, and both were invisible to the
 * happy path:
 *
 *  1. `generateSitemaps()` moved the output to /sitemap/N.xml and left
 *     /sitemap.xml — the only URL robots.txt advertises — returning 404.
 *  2. The shard dispatcher compared `id === 1` while Next passes `id` as a
 *     STRING, so the article shard re-served the static shard and every blog
 *     post vanished. `id >= 2` kept working because `>=` coerces, so products
 *     looked correct and hid it.
 *
 * The structural fix is a single sitemap with no shard dispatch at all, so the
 * first test here is that `generateSitemaps` is GONE. Reintroducing it without
 * a `<sitemapindex>` route re-breaks /sitemap.xml, and nothing else would say so.
 */

import sitemap, { STATIC_ROUTES } from './sitemap'
import * as sitemapModule from './sitemap'

const BASE = 'http://localhost:3000'

const PRODUCTS = { products: [{ slug: 'led-bar', updatedAt: '2026-08-01T00:00:00.000Z' }] }
const CATEGORIES = { categories: [{ slug: 'lighting', updatedAt: '2026-08-02T00:00:00.000Z' }] }
const BRANDS = { brands: [{ slug: 'auxbeam', updatedAt: '2026-08-03T00:00:00.000Z' }] }
const ARTICLES = { data: [{ slug: 'thar-roxx-accessories', publishedAt: '2026-08-04T00:00:00.000Z' }] }
const VEHICLES = { vehicles: [{ slug: 'mahindra-thar-roxx', make: 'Mahindra', model: 'Thar Roxx', updatedAt: '2026-08-05T00:00:00.000Z' }] }
const THAR_ROXX = `${BASE}/vehicles/Mahindra/Thar%20Roxx`

/** Route each upstream path to a canned body; `overrides` can fail one source. */
function mockApi(overrides: Record<string, { ok?: boolean; body?: unknown }> = {}) {
  global.fetch = jest.fn(async (url: string) => {
    const path = String(url)
    const match = (frag: string) => path.includes(frag)

    const pick = (): { ok?: boolean; body?: unknown } => {
      if (match('/products/count')) return overrides.count ?? { body: { total: 1 } }
      if (match('/products/sitemap')) return overrides.products ?? { body: PRODUCTS }
      if (match('/categories/sitemap')) return overrides.categories ?? { body: CATEGORIES }
      if (match('/brands/sitemap')) return overrides.brands ?? { body: BRANDS }
      if (match('/vehicles/sitemap')) return overrides.vehicles ?? { body: VEHICLES }
      if (match('/media/articles/sitemap')) return overrides.articles ?? { body: ARTICLES }
      if (match('/features/storefront')) return overrides.features ?? { body: { flags: {} } }
      return { body: {} }
    }

    const { ok = true, body = {} } = pick()
    return { ok, status: ok ? 200 : 500, statusText: ok ? 'OK' : 'Error', json: async () => body }
  }) as unknown as typeof fetch
}

const urls = async () => (await sitemap()).map((e) => e.url)

beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
  mockApi()
})

afterEach(() => jest.restoreAllMocks())

describe('sitemap shape', () => {
  it('does NOT export generateSitemaps — that is what 404s /sitemap.xml', () => {
    expect((sitemapModule as Record<string, unknown>).generateSitemaps).toBeUndefined()
  })

  it('takes no shard id — a single sitemap has nothing to dispatch on', () => {
    expect(sitemap.length).toBe(0)
  })
})

describe('sitemap contents', () => {
  it('includes every source, each at its own URL shape', async () => {
    const found = await urls()
    expect(found).toContain(`${BASE}/products/led-bar`)
    expect(found).toContain(`${BASE}/categories/lighting`)
    expect(found).toContain(`${BASE}/brands/auxbeam`)
    // Blog posts live under /blog (moved from the site root in 2026-11).
    expect(found).toContain(`${BASE}/blog/thar-roxx-accessories`)
    expect(found).not.toContain(`${BASE}/thar-roxx-accessories`)
  })

  // 2026-12-10: /vehicles/<make>/<model> is the canonical vehicle page, and
  // /model/<slug> redirects to it — so the sitemap lists /vehicles, never /model.
  it('submits the /vehicles index, each make and each vehicle — and no /model or /models URL', async () => {
    const found = await urls()
    expect(found).toContain(`${BASE}/vehicles`)
    expect(found).toContain(`${BASE}/vehicles/Mahindra`)
    expect(found).toContain(THAR_ROXX)
    expect(found.some((u) => /\/models?(\/|$)/.test(u.slice(BASE.length)))).toBe(false)
    expect(found.some((u) => /\/page\/\d/.test(u))).toBe(false)
  })

  it('lists one make page per make (case-insensitive) with its newest vehicle date', async () => {
    mockApi({
      vehicles: { body: { vehicles: [
        { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo', updatedAt: '2026-11-30T08:44:27.000Z' },
        { slug: 'toyota-fortuner', make: 'toyota', model: 'Fortuner', updatedAt: '2026-12-01T00:00:00.000Z' },
        { slug: 'land-rover-defender', make: 'Land Rover', model: 'Defender', updatedAt: '2026-10-01T00:00:00.000Z' },
        { slug: 'mitsubishi-pajero', make: 'Mitsubishi', model: 'Pajero SFX / GLX', updatedAt: '2026-10-01T00:00:00.000Z' },
      ] } },
    })
    const entries = await sitemap()
    const vehicleUrls = entries.map((e) => e.url).filter((u) => u.startsWith(`${BASE}/vehicles`))
    expect(vehicleUrls).toEqual([
      `${BASE}/vehicles`,
      `${BASE}/vehicles/Toyota`,
      `${BASE}/vehicles/Land%20Rover`,
      `${BASE}/vehicles/Mitsubishi`,
      `${BASE}/vehicles/Toyota/Hilux%20Travo`,
      `${BASE}/vehicles/toyota/Fortuner`,
      `${BASE}/vehicles/Land%20Rover/Defender`,
      // A slash in a model name stays inside its segment.
      `${BASE}/vehicles/Mitsubishi/Pajero%20SFX%20%2F%20GLX`,
    ])
    const toyota = entries.find((e) => e.url === `${BASE}/vehicles/Toyota`)
    expect(toyota?.lastModified).toEqual(new Date('2026-12-01T00:00:00.000Z'))
    const index = entries.find((e) => e.url === `${BASE}/vehicles`)
    expect(index?.lastModified).toEqual(new Date('2026-12-01T00:00:00.000Z'))
  })

  it('gives a vehicle entry its real updatedAt and skips rows without make + model', async () => {
    mockApi({
      vehicles: { body: { vehicles: [
        { slug: 'toyota-hilux-travo', make: 'Toyota', model: 'Hilux Travo', updatedAt: '2026-11-30T08:44:27.000Z' },
        { slug: 'no-model', make: 'Toyota' },
        { slug: 'no-make', model: 'Hilux' },
        { updatedAt: '2026-11-30T08:44:27.000Z' },
      ] } },
    })
    const entries = await sitemap()
    const models = entries.filter((e) => /\/vehicles\/[^/]+\/[^/]+$/.test(e.url))
    expect(models.map((e) => e.url)).toEqual([`${BASE}/vehicles/Toyota/Hilux%20Travo`])
    expect(models[0].lastModified).toEqual(new Date('2026-11-30T08:44:27.000Z'))
  })

  it('drops the /vehicles pages an admin set to noindex (PageSeo paths are lowercase)', async () => {
    mockApi({
      vehicles: { body: {
        noindexPaths: ['/vehicles/land%20rover', '/vehicles'],
        vehicles: [
          { slug: 'toyota-hilux', make: 'Toyota', model: 'Hilux', updatedAt: '2026-11-30T00:00:00.000Z' },
          { slug: 'land-rover-defender', make: 'Land Rover', model: 'Defender', updatedAt: '2026-10-01T00:00:00.000Z' },
        ],
      } },
    })
    const found = await urls()
    expect(found).not.toContain(`${BASE}/vehicles`)
    expect(found).not.toContain(`${BASE}/vehicles/Land%20Rover`)
    // Hiding a make page hides that page only, not its vehicles.
    expect(found).toContain(`${BASE}/vehicles/Land%20Rover/Defender`)
    expect(found).toContain(`${BASE}/vehicles/Toyota`)
    expect(found).toContain(`${BASE}/vehicles/Toyota/Hilux`)
  })

  it('emits the home page without a trailing slash', async () => {
    const found = await urls()
    expect(found).toContain(BASE)
    expect(found).not.toContain(`${BASE}/`)
  })

  it('never submits /shop — it is a redirect competing with /products', async () => {
    const found = await urls()
    expect(found).not.toContain(`${BASE}/shop`)
    expect(found).toContain(`${BASE}/products`)
  })

  it('never submits /about — it redirects to /about-us', async () => {
    const found = await urls()
    expect(found).not.toContain(`${BASE}/about`)
    expect(found).toContain(`${BASE}/about-us`)
  })

  it('has no duplicate URLs', async () => {
    const found = await urls()
    expect(found.length).toBe(new Set(found).size)
  })

  it('gives every entity entry its real content date as lastModified', async () => {
    const byUrl = new Map((await sitemap()).map((e) => [e.url, e]))
    const iso = (u: string) => (byUrl.get(u)?.lastModified as Date).toISOString()
    expect(iso(`${BASE}/products/led-bar`)).toBe('2026-08-01T00:00:00.000Z')
    expect(iso(`${BASE}/categories/lighting`)).toBe('2026-08-02T00:00:00.000Z')
    expect(iso(`${BASE}/brands/auxbeam`)).toBe('2026-08-03T00:00:00.000Z')
    expect(iso(`${BASE}/blog/thar-roxx-accessories`)).toBe('2026-08-04T00:00:00.000Z')
  })

  // Static pages used to carry the generation time, so all ~24 "changed" every
  // hour. A made-up lastmod makes Google distrust the real ones too.
  it('omits lastModified on static pages instead of stamping "now"', async () => {
    const entries = await sitemap()
    const staticUrls = new Set(STATIC_ROUTES.map(([p]) => (p === '/' ? BASE : `${BASE}${p}`)))
    const statics = entries.filter((e) => staticUrls.has(e.url))
    // Minus the Pre-Order Terms, a 404 until pre-orders are switched on.
    expect(statics.length).toBe(STATIC_ROUTES.length - 1)
    expect(statics.map((e) => e.url)).not.toContain(`${BASE}/pre-order-terms`)
    for (const entry of statics) expect(entry.lastModified).toBeUndefined()
  })

  it('submits the Pre-Order Terms once pre-orders are switched on', async () => {
    mockApi({ features: { body: { flags: { 'advance-booking': true } } } })
    expect(await urls()).toContain(`${BASE}/pre-order-terms`)
  })

  it('omits lastModified when the source has no valid date, never falls back to now', async () => {
    mockApi({ products: { body: { products: [
      { slug: 'no-date' },
      { slug: 'bad-date', updatedAt: 'not-a-date' },
    ] } }, count: { body: { total: 2 } } })
    const byUrl = new Map((await sitemap()).map((e) => [e.url, e]))
    expect(byUrl.get(`${BASE}/products/no-date`)?.lastModified).toBeUndefined()
    expect(byUrl.get(`${BASE}/products/bad-date`)?.lastModified).toBeUndefined()
  })

  it('walks every product page, not just the first', async () => {
    mockApi({
      count: { body: { total: 260 } }, // 260 > PRODUCT_PAGE_SIZE (250) ⇒ 2 pages
      products: { body: PRODUCTS },
    })
    await sitemap()
    const paths = (global.fetch as jest.Mock).mock.calls.map((c) => String(c[0]))
    expect(paths.some((p) => p.includes('page=1'))).toBe(true)
    expect(paths.some((p) => p.includes('page=2'))).toBe(true)
  })
})

describe('upstream failure', () => {
  it('a failing vehicles API does not take the other sources down', async () => {
    jest.resetModules()
    const fresh = (await import('./sitemap')).default
    mockApi({ vehicles: { ok: false } })
    const found = (await fresh()).map((e) => e.url)
    expect(found.some((u) => u.startsWith(`${BASE}/vehicles`))).toBe(false)
    expect(found).toContain(`${BASE}/products/led-bar`)
    expect(found).toContain(`${BASE}/categories/lighting`)
    expect(found).toContain(`${BASE}/brands/auxbeam`)
    expect(found).toContain(`${BASE}/blog/thar-roxx-accessories`)
  })

  it('serves the last good vehicle list when the vehicles API fails', async () => {
    await sitemap() // warms the per-source cache
    mockApi({ vehicles: { ok: false } })
    expect(await urls()).toContain(THAR_ROXX)
  })

  it('treats a malformed vehicles body as a failure, not as "no vehicles"', async () => {
    await sitemap()
    mockApi({ vehicles: { body: { error: 'oops' } } })
    expect(await urls()).toContain(THAR_ROXX)
  })

  it('keeps the other sources when one API is down', async () => {
    mockApi({ articles: { ok: false } })
    const found = await urls()
    expect(found).toContain(`${BASE}/products/led-bar`)
    expect(found).toContain(`${BASE}/categories/lighting`)
    expect(found).toContain(`${BASE}/brands/auxbeam`)
    expect(found).not.toContain(`${BASE}/blog/thar-roxx-accessories`)
  })

  it('still emits the static routes when every API is down', async () => {
    mockApi({
      count: { ok: false },
      products: { ok: false },
      categories: { ok: false },
      brands: { ok: false },
      vehicles: { ok: false },
      articles: { ok: false },
    })
    const found = await urls()
    expect(found).toContain(BASE)
    expect(found).toContain(`${BASE}/terms`)
  })

  it('serves the last good product list rather than dropping the section', async () => {
    await sitemap() // warms the per-source cache
    mockApi({ count: { ok: false } })
    const found = await urls()
    expect(found).toContain(`${BASE}/products/led-bar`)
  })
})

describe('static route table', () => {
  it('declares a valid changeFrequency and priority for every route', () => {
    const FREQS = ['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']
    for (const [path, freq, priority] of STATIC_ROUTES) {
      expect(path.startsWith('/')).toBe(true)
      expect(FREQS).toContain(freq)
      expect(priority).toBeGreaterThan(0)
      expect(priority).toBeLessThanOrEqual(1)
    }
  })

  it('lists each path once', () => {
    const paths = STATIC_ROUTES.map(([p]) => p)
    expect(paths.length).toBe(new Set(paths).size)
  })
})
