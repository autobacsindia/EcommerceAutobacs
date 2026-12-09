# Runbook — legacy WordPress (`/wp-content/`) images

**Status 2026-12-09:** the apex `autobacsindia.com` already resolves to Vercel, and the
new storefront's middleware answers **410 Gone** for every `/wp-content/` path
(`Front-end/web/src/lib/legacyPaths.ts`). So every `wp-content` URL still stored in
MongoDB is **already a broken image** — this is cleanup, not prevention.

## What is left (read-only prod audit, 2026-12-09)

`railway run node scripts/audit-wp-content-refs.js` (all 172 collections scanned):

| Collection | Docs | URLs | Where | Notes |
|---|---|---|---|---|
| `orders` | 1,425 | 1,533 | `items[].image` | Imported WooCommerce orders, 2023-11 → 2026-07. 1,472 lines link to a product (400 products, all with an R2 image); 61 lines have no product. |
| `articles` | 2 | 5 | `content` | Only the WordPress lightbox `<a href>` around images that are **already on R2**. The blog page strips these links on read (`cleanArticleHTML`), so readers see nothing broken. |
| products, categories, brands, vehicles, banners, SEO, reels, … | 0 | 0 | | Clean. |

485 distinct files. A HEAD check of all 485 from outside returned 403/410 (Vercel) —
none can be downloaded from the apex any more.

## The migration — `scripts/migrate-wp-content-images.js`

Resolves each legacy URL, best first, and rewrites it in place:

1. **Lightbox pair** — `<a href="wp-content/…"><img src="R2…">` → the href becomes the
   wrapped image. Exact, no download. Fixes the 5 blog URLs.
2. **Rehost** — download the original, verify by its bytes it is a JPEG/PNG/WebP/GIF/AVIF
   (≤ 15 MB; SVG and HTML refused), upload to R2 at
   `autobacs/wp-legacy/YYYY/MM/<hash>-<name>.<ext>` (same file → same key, uploaded once).
   Needs a source, because the apex no longer serves them:
   - `--source-origin https://<old-wp-host>` if the old WordPress server is still running
     under another address, or
   - `--source-dir /path/to/wp-content` from a backup of the uploads folder.
3. **Product image (orders only, opt-in `--orders-product-image`)** — an order line shows
   its product's current primary image. Not the exact photo the customer saw, but the same
   product. Fixes 1,472 of 1,533 lines; the 61 product-less lines stay as they are.

Anything it cannot resolve is left exactly as it is and listed.

### Owner-run steps (production is read-only for sessions)

Run from `Back-end/server` in a folder with **no `.env`** (so only Railway's variables apply):

```bash
# 1. Dry run — prints counts and sample before/after, writes nothing
railway run node scripts/migrate-wp-content-images.js --orders-product-image

# 2. Canary: 5 documents
railway run node scripts/migrate-wp-content-images.js --orders-product-image --apply --limit 5

# 3. Everything
railway run node scripts/migrate-wp-content-images.js --orders-product-image --apply
```

Each `--apply` writes, before touching anything, a field manifest
`migration-manifests/wp-content-rewrite-<time>.jsonl`; rehosted files are appended to
`migration-manifests/wp-content-url-map.jsonl` (old URL → new URL) as they upload, so a
crashed run resumes where it stopped. Writes are guarded on the old value, so a field an
admin edited mid-run is skipped.

### After `--apply`

The script revalidates the affected storefront cache tags itself. Then:

```bash
railway run npm run flush-cache          # Redis route:* / public:* (private network)
railway run node scripts/generate-image-variants.js --prefix=autobacs/wp-legacy/ --apply   # only if step 2 rehosted files
railway run node scripts/audit-wp-content-refs.js   # expect only the unresolved lines
```

### Rollback

```bash
railway run node scripts/migrate-wp-content-images.js --rollback migration-manifests/wp-content-rewrite-<time>.jsonl --apply
railway run npm run flush-cache
```

Restores each field only where it still holds the value the migration wrote. R2 objects
are left in place (shared, harmless).

## Keeping it clean

- `models/plugins/noLegacyWpUrls.js` on Product, Category, Brand, Article, Vehicle,
  PromoBanner, PressCoverage, PageSeo, SpinPrize, Reel, FestivalTheme, FestivalOffer:
  a save or update that **adds** an `autobacsindia.com/wp-content/` URL (absolute, www,
  Jetpack `i0.wp.com`, or relative in HTML) is refused with a 400. A document that still
  holds one from before can be edited normally.
- `deleteHostedImages` and `POST /uploads/cleanup` never delete `autobacs/wp-legacy/*`
  keys: those files are shared by many documents.
- **WordPress sync (`services/wordpressSyncService.js`, off unless `WP_SYNC_ENABLED=true`,
  or `scripts/run-wordpress-sync.js` by hand):** any product or category write that would
  add a WooCommerce image on `autobacsindia.com/wp-content/` is now refused and counted as
  `failed` in the sync stats; writes that keep the images a row already has go through. This is intended: the link would
  not load. If the sync is ever needed again, point it at a WordPress host that still
  serves files and let its image step rehost them before saving.

## Later, separate step (after the migration is verified)

- Remove the dead `NEXT_PUBLIC_ALLOW_WP_IMAGES` line from `Front-end/web/.env.example`
  (nothing reads it; `next.config.ts` has used a custom loader with no `remotePatterns`
  for months, and CSP `img-src` never listed the apex).
- Update the `wp-content` gotcha in the root `CLAUDE.md` (says "migrate to Cloudinary";
  the store is R2 and the apex has already moved).
