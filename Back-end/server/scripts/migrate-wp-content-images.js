/**
 * Rehost every WordPress `/wp-content/` image still referenced in Mongo onto R2,
 * and rewrite the references.
 *
 * Why: `autobacsindia.com` still serves WordPress. At cutover the apex moves to
 * the new storefront and every `autobacsindia.com/wp-content/...` URL in the
 * database dies — product photos, category tiles, brand logos, blog covers and
 * the images inside blog HTML. Size the job first with
 * scripts/audit-wp-content-refs.js.
 *
 * ── What it does ────────────────────────────────────────────────────────────
 *   1. SCAN the target collections for our legacy URLs (utils/wpContentUrls.js
 *      is the one definition: apex + www + Jetpack i0.wp.com + relative
 *      `/wp-content/` paths in HTML).
 *   2. REHOST each DISTINCT file once (--apply only): download, verify it is a
 *      real raster image by its BYTES (JPEG/PNG/WebP/GIF/AVIF — never SVG, never
 *      an HTML error page served with a 200), cap the size, upload to the public
 *      R2 bucket under a key derived from the source URL
 *      (`autobacs/wp-legacy/YYYY/MM/<hash>-<name>.<ext>`). Same source → same
 *      key, so the same file used by fifty products is stored once and a re-run
 *      overwrites instead of duplicating.
 *   3. REWRITE every string field holding one of those URLs — whole-value
 *      fields, arrays of URL strings, and URLs embedded inside HTML (blog
 *      `content`, `srcset`, inline styles). A product image row also gets its
 *      `public_id` set to the new key, because Product requires a delete handle
 *      for every image we host (and `deleteHostedImages` skips shared
 *      wp-legacy keys, so one product cannot delete another's photo).
 *
 * ── Safety ──────────────────────────────────────────────────────────────────
 *   - DRY RUN by default: scans and reports, downloads and writes nothing.
 *     `--apply` uploads and writes.
 *   - RESUMABLE: every rehosted file is appended to the URL map
 *     (migration-manifests/wp-content-url-map.jsonl: old URL → new URL) the
 *     moment it is uploaded. A re-run reads the map and skips those downloads.
 *   - IDEMPOTENT: a rewritten field no longer matches, so re-running finds
 *     only what is left. Writes are per-field `$set` guarded by the OLD value
 *     (`{ _id, [path]: old }`), so a field an admin edited mid-run is skipped,
 *     never clobbered.
 *   - ROLLBACK: a per-run JSONL of every field change is written BEFORE the
 *     first write; no manifest, no run. `--rollback <file> --apply` restores
 *     each field only where it still holds the value this script wrote.
 *     The R2 objects are left in place (harmless; WordPress is still live).
 *   - Orders are immutable financial records: only `items[].image` is touched.
 *   - Tripwires: `--max` (documents) aborts an unexpectedly large plan;
 *     `--limit N` changes at most N documents (canary).
 *   - Failed downloads (404, not an image, too big) are reported and the URL is
 *     left exactly as it is — never replaced with a guess.
 *
 * ── After --apply (operator, see docs/RUNBOOK-cdn-redis-vercel.md) ──────────
 *   - the script revalidates the affected Next.js cache tags itself (HTTP);
 *   - Redis lives on Railway's private network: run `railway run npm run
 *     flush-cache` (purges route:* / public:*) — the API keeps serving the old
 *     URLs from cache until then;
 *   - `railway run node scripts/generate-image-variants.js --prefix=autobacs/wp-legacy/ --apply` so the new objects
 *     get AVIF/WebP variants (the image Worker serves the original meanwhile).
 *
 * Usage (from a folder with NO .env, so only Railway's vars apply):
 *   railway run node scripts/migrate-wp-content-images.js
 *   railway run node scripts/migrate-wp-content-images.js --collection articles
 *   railway run node scripts/migrate-wp-content-images.js --apply --limit 5
 *   railway run node scripts/migrate-wp-content-images.js --apply
 *   railway run node scripts/migrate-wp-content-images.js --rollback migration-manifests/<file>.jsonl --apply
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import mongoose from 'mongoose';
import {
  findWpUrls, canonicalSource, legacyKeyFor, rewriteWpUrls, sniffImage, absolutize, isOurWpUrl, legacyHosts, LEGACY_ORIGIN,
} from '../utils/wpContentUrls.js';

/**
 * Collections to rewrite and, where restricted, the root fields allowed.
 * `null` = walk the whole document (catalog/content: every URL is a pointer).
 */
export const TARGETS = {
  products: null,
  categories: null,
  brands: null,
  articles: null,
  vehicles: null,
  promobanners: null,
  presscoverages: null,
  pageseos: null,
  spinprizes: null,
  reels: null,
  // Immutable financial records: the image is the ONLY pointer on an order line.
  orders: ['items'],
};

/** Per-file download cap. The largest real WP upload is a few MB. */
export const MAX_BYTES = 15 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const CONCURRENCY = 4;

// ── Pure planning (exported for tests) ──────────────────────────────────────

/**
 * Plan the `$set`s for one document given a URL map (canonical → new URL).
 *
 * @param {object} doc
 * @param {Map<string,string>} mapping canonicalSource → new URL
 * @param {string[]|null} allowedRoots
 * @param {(url:string)=>string} keyForUrl new URL → R2 key (for public_id)
 * @returns {{ sets: object, changes: Array<{path,from,to}>, missing: string[] }}
 */
export const planDocument = (doc, mapping, allowedRoots = null, keyForUrl = () => '', hosts = legacyHosts()) => {
  const sets = {};
  const changes = [];
  const missing = new Set();

  const visitString = (value, p, parent) => {
    if (typeof value !== 'string' || !value.includes('wp-content')) return;
    const { value: next, replaced, missing: miss } = rewriteWpUrls(value, mapping, hosts);
    miss.forEach((m) => missing.add(m));
    if (!replaced) return;
    sets[p] = next;
    changes.push({ path: p, from: value, to: next });

    // An image row `{ url, public_id }` whose WHOLE url moved: give it the delete
    // handle Product requires for hosted images. Only when the id is empty or
    // was not ours — never overwrite a real handle.
    const lastDot = p.lastIndexOf('.');
    const field = lastDot === -1 ? p : p.slice(lastDot + 1);
    if (field === 'url' && parent && !Array.isArray(parent) && 'url' in parent && value.trim() === findWpUrls(value, { hosts })[0]) {
      const key = keyForUrl(next);
      const cur = parent.public_id;
      if (key && (cur === undefined || cur === null || cur === '' || isOurWpUrl(String(cur), hosts))) {
        const idPath = `${p.slice(0, lastDot + 1)}public_id`;
        sets[idPath] = key;
        changes.push({ path: idPath, from: cur ?? null, to: key });
      }
    }
  };

  const walk = (node, trail) => {
    if (node === null || typeof node !== 'object' || node instanceof Date || Buffer.isBuffer(node) || node._bsontype) return;
    const entries = Array.isArray(node) ? node.map((v, i) => [String(i), v]) : Object.entries(node);
    for (const [k, v] of entries) {
      if (k === '_id') continue;
      const p = trail ? `${trail}.${k}` : k;
      if (typeof v === 'string') visitString(v, p, node);
      else walk(v, p);
    }
  };

  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue;
    if (allowedRoots && !allowedRoots.includes(k)) continue;
    if (typeof v === 'string') visitString(v, k, doc);
    else walk(v, k);
  }
  return { sets, changes, missing: [...missing] };
};

/** Every distinct legacy source (canonical) referenced by a doc. */
export const sourcesIn = (doc, allowedRoots = null, hosts = legacyHosts()) => {
  const out = new Map(); // canonical → spelling as found
  const visit = (v) => {
    if (typeof v === 'string') {
      for (const u of findWpUrls(v, { hosts })) {
        try { const c = canonicalSource(u); if (!out.has(c)) out.set(c, u); } catch { /* unparsable — reported as missing later */ }
      }
      return;
    }
    if (v === null || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v) || v._bsontype) return;
    (Array.isArray(v) ? v : Object.values(v)).forEach(visit);
  };
  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue;
    if (allowedRoots && !allowedRoots.includes(k)) continue;
    visit(v);
  }
  return out;
};

/**
 * WordPress wraps every inserted image in a lightbox link to the full-size file:
 *   <a href="https://autobacsindia.com/wp-content/…/x.jpg"><img src="…"></a>
 * When the <img> was already rehosted (the blog import did that) the link is
 * the only dead part, and the wrapped <img> IS the same picture. Map the link
 * to it — exact, and no download needed.
 *
 * @returns {Map<string,string>} canonicalSource(href) → img src
 */
export const pairedLightboxCopies = (html, hosts = legacyHosts()) => {
  const out = new Map();
  if (typeof html !== 'string' || !html.includes('wp-content')) return out;
  const re = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>\s*<img\b[^>]*\bsrc=["']([^"']+)["']/gi;
  for (const m of html.matchAll(re)) {
    const [, href, src] = m;
    if (!isOurWpUrl(href, hosts) || isOurWpUrl(src, hosts) || !/^https:\/\//.test(src)) continue;
    try { out.set(canonicalSource(href), src); } catch { /* unparsable href — left alone */ }
  }
  return out;
};

/**
 * Opt-in fallback for imported WooCommerce orders (`--orders-product-image`):
 * a line whose WordPress image is gone shows the linked product's CURRENT
 * primary image instead. Only ever a hosted (non-WordPress) image; a line with
 * no product, or a product without one, is left as it is.
 *
 * @param {object} order
 * @param {Map<string,string>} productImage productId → image url
 * @returns {Map<string,string>} canonicalSource(item.image) → product image
 */
export const orderLineFallbacks = (order, productImage, hosts = legacyHosts()) => {
  const out = new Map();
  for (const item of Array.isArray(order?.items) ? order.items : []) {
    if (!item || !isOurWpUrl(String(item.image || ''), hosts) || !item.product) continue;
    const img = productImage.get(String(item.product));
    if (!img || isOurWpUrl(img, hosts)) continue;
    try {
      const c = canonicalSource(item.image);
      if (!out.has(c)) out.set(c, img);
    } catch { /* left alone */ }
  }
  return out;
};

/** A product's display image: the primary, else the first. */
export const primaryImageOf = (product) => {
  const imgs = Array.isArray(product?.images) ? product.images : [];
  const pick = imgs.find((i) => i?.isPrimary && i?.url) || imgs.find((i) => i?.url);
  return pick ? pick.url : '';
};

// ── Download (untrusted input) ──────────────────────────────────────────────

/**
 * Download one legacy file and prove it is an image we serve.
 * Redirects are followed only to our own legacy hosts (no open fetch).
 * @returns {Promise<{ buf: Buffer, mime: string, ext: string }>}
 */
export const downloadImage = async (canon, {
  fetchImpl = fetch, maxBytes = MAX_BYTES, hosts = legacyHosts(), sourceOrigin = '', sourceDir = '',
} = {}) => {
  const { pathname } = new URL(canon);

  // A local copy of wp-content (a backup of the WordPress uploads folder).
  if (sourceDir) {
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    const root = path.resolve(sourceDir);
    const file = path.resolve(root, rel.replace(/^wp-content\//, ''));
    if (!file.startsWith(`${root}${path.sep}`)) throw new Error('path escapes --source-dir');
    if (!fs.existsSync(file)) throw new Error('not in --source-dir');
    const { size } = fs.statSync(file);
    if (size > maxBytes) throw new Error(`too large (${size} bytes)`);
    const buf = fs.readFileSync(file);
    const kind = sniffImage(buf);
    if (!kind) throw new Error('bytes are not a JPEG/PNG/WebP/GIF/AVIF image');
    return { buf, ...kind };
  }

  // The old WordPress server under another address (the apex already points
  // at the new storefront, which answers 410 for /wp-content/).
  let allowed = hosts;
  let url = canon;
  if (sourceOrigin) {
    const o = new URL(sourceOrigin);
    url = `${o.origin}${pathname}`;
    allowed = [...hosts, o.host.toLowerCase()];
  }
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), headers: { 'user-agent': 'autobacs-media-migration/1.0' } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const next = new URL(res.headers.get('location') || '', url);
      if (next.protocol !== 'https:' || !allowed.includes(next.host.toLowerCase())) throw new Error(`redirect off our hosts → ${next.host}`);
      url = next.toString();
      continue;
    }
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes) throw new Error(`too large (${declared} bytes)`);
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.startsWith('image/')) throw new Error(`not an image (content-type ${ctype || 'none'})`);

    // Stream with a running cap — content-length can lie or be absent.
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > maxBytes) throw new Error(`too large (> ${maxBytes} bytes)`);
      chunks.push(Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    const kind = sniffImage(buf);
    if (!kind) throw new Error(`bytes are not a JPEG/PNG/WebP/GIF/AVIF image (content-type said ${ctype})`);
    return { buf, ...kind };
  }
  throw new Error('too many redirects');
};

// ── CLI ─────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d = '') => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const bar = (c = '─') => console.log(c.repeat(78));
const uriHost = (u) => String(u || '').replace(/^mongodb(\+srv)?:\/\//, '').replace(/^.*@/, '').split(/[/?]/)[0] || '(unknown)';

const MANIFEST_DIR = path.resolve('migration-manifests');
const MAP_FILE = path.join(MANIFEST_DIR, 'wp-content-url-map.jsonl');

/** Load the resumable URL map: canonical → { url, key }. */
const loadMap = (file) => {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); if (e.from && e.to && e.key) map.set(e.from, { url: e.to, key: e.key }); } catch { /* torn last line after a crash */ }
  }
  return map;
};

const runRollback = async (db, file, apply) => {
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
  console.log(`rollback entries: ${lines.length} document(s)`);
  if (!apply) { console.log('DRY RUN — re-run with --apply to restore.'); return; }
  let restored = 0; let skipped = 0;
  for (const line of lines) {
    const e = JSON.parse(line);
    for (const c of e.changes) {
      // Restore only where the field still holds what we wrote.
      const r = await db.collection(e.collection).updateOne(
        { _id: new mongoose.Types.ObjectId(e.id), [c.path]: c.to },
        c.from === null ? { $unset: { [c.path]: '' } } : { $set: { [c.path]: c.from } },
      );
      if (r.modifiedCount) restored += 1; else skipped += 1;
    }
  }
  console.log(`restored ${restored} field(s); ${skipped} skipped (changed since, or already restored)`);
  console.log('Then: railway run npm run flush-cache');
};

const main = async () => {
  const APPLY = flag('apply');
  const ONLY = opt('collection', '');
  const ROLLBACK = opt('rollback', '');
  const MAX = Number(opt('max', 20000));
  const LIMIT = Number(opt('limit', 0)) || Infinity;

  const { MONGODB_URI, MONGO_URI } = process.env;
  if (MONGODB_URI && MONGO_URI && uriHost(MONGODB_URI) !== uriHost(MONGO_URI)) {
    console.error('✋ ABORT: MONGODB_URI and MONGO_URI point at DIFFERENT clusters. Run via `railway run` from a folder with no .env.');
    process.exit(1);
  }
  const uri = MONGO_URI || MONGODB_URI;
  if (!uri) { console.error('✋ ABORT: no MONGO_URI'); process.exit(1); }
  // autoIndex/autoCreate off — this points at PROD.
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db;

  bar('═');
  console.log('MIGRATE WP-CONTENT IMAGES → R2');
  bar('═');
  console.log(`mode       : ${APPLY ? '*** APPLY (uploading + writing) ***' : 'DRY RUN (no downloads, no writes)'}`);
  console.log(`cluster    : ${uriHost(uri)} / ${db.databaseName}`);
  console.log(`collections: ${ONLY || Object.keys(TARGETS).join(', ')}`);
  console.log(`legacy hosts: ${legacyHosts().join(', ')}`);
  console.log(`delivery   : ${process.env.R2_PUBLIC_BASE_URL || '(UNSET)'}`);
  if (LIMIT !== Infinity) console.log(`limit      : ${LIMIT} document(s)`);
  bar();

  if (ROLLBACK) { await runRollback(db, ROLLBACK, APPLY); await mongoose.disconnect(); return; }

  if (APPLY && !process.env.R2_PUBLIC_BASE_URL) {
    console.error('✋ ABORT: R2_PUBLIC_BASE_URL is not set — every new URL would be empty.');
    await mongoose.disconnect(); process.exit(1);
  }

  const names = ONLY ? [ONLY] : Object.keys(TARGETS);
  for (const n of names) {
    if (!(n in TARGETS)) { console.error(`✋ ABORT: "${n}" is not a target collection.`); await mongoose.disconnect(); process.exit(1); }
  }

  // ── 1. Scan ───────────────────────────────────────────────────────────────
  // A legacy URL can be resolved three ways, best first:
  //   lightbox pair  — the wrapped <img> already on R2 (exact, no download)
  //   rehost         — download from WordPress (--source-origin / --source-dir)
  //   product image  — orders only, opt-in (--orders-product-image)
  const PRODUCT_FALLBACK = flag('orders-product-image');
  const SOURCE_ORIGIN = opt('source-origin', '');
  const SOURCE_DIR = opt('source-dir', '');
  const docsWith = [];       // { name, _id }
  const needed = new Set();  // canonicals some document can only get by download
  const orderProductIds = new Set();
  const localFor = (doc, productImage) => {
    const pairs = new Map();
    const visit = (v) => {
      if (typeof v === 'string') { for (const [c, u] of pairedLightboxCopies(v)) if (!pairs.has(c)) pairs.set(c, u); return; }
      if (v === null || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v) || v._bsontype) return;
      (Array.isArray(v) ? v : Object.values(v)).forEach(visit);
    };
    visit(doc);
    const fallbacks = productImage ? orderLineFallbacks(doc, productImage) : new Map();
    return { pairs, fallbacks };
  };
  let totalSources = 0;
  for (const name of names) {
    const roots = TARGETS[name];
    let n = 0;
    for await (const doc of db.collection(name).find({}, { batchSize: 500 })) {
      const s = sourcesIn(doc, roots);
      if (!s.size) continue;
      n += 1; totalSources += s.size;
      docsWith.push({ name, _id: doc._id });
      const { pairs } = localFor(doc, null);
      for (const c of s.keys()) if (!pairs.has(c)) needed.add(c);
      if (name === 'orders') for (const it of doc.items || []) if (it?.product && isOurWpUrl(String(it.image || ''))) orderProductIds.add(String(it.product));
    }
    console.log(`  ${name.padEnd(16)} ${n} document(s) with legacy URLs`);
  }

  // Product images for the order fallback, one batched read.
  let productImage = null;
  if (PRODUCT_FALLBACK && orderProductIds.size) {
    productImage = new Map();
    const ids = [...orderProductIds].map((x) => new mongoose.Types.ObjectId(x));
    for await (const pr of db.collection('products').find({ _id: { $in: ids } }, { projection: { images: 1 } })) {
      const img = primaryImageOf(pr);
      if (img && !isOurWpUrl(img)) productImage.set(String(pr._id), img);
    }
    console.log(`order fallback: ${productImage.size} of ${orderProductIds.size} linked products have a hosted image`);
  }

  fs.mkdirSync(MANIFEST_DIR, { recursive: true });
  const map = loadMap(MAP_FILE);
  const todo = [...needed].filter((c) => !map.has(c));
  console.log(`legacy URL occurrences (per doc): ${totalSources}`);
  console.log(`files needing a download: ${needed.size}  (already rehosted: ${needed.size - todo.length}, to fetch: ${todo.length})`);
  console.log(`download source: ${SOURCE_DIR ? `dir ${SOURCE_DIR}` : (SOURCE_ORIGIN || `${LEGACY_ORIGIN} (the apex — answers 410 since cutover)`)}`);
  bar();

  if (!APPLY) {
    // Plan as if every download succeeded, so the dry run shows real paths.
    const fake = new Map([...needed].map((c) => [c, map.get(c)?.url || `<download>/${legacyKeyFor(c, 'jpg')}`]));
    let shown = 0; let fields = 0; let docs = 0; let byPair = 0; let byProduct = 0;
    for (const { name, _id } of docsWith) {
      const doc = await db.collection(name).findOne({ _id });
      if (!doc) continue;
      const { pairs, fallbacks } = localFor(doc, name === 'orders' ? productImage : null);
      byPair += pairs.size; byProduct += [...fallbacks.keys()].filter((c) => !map.has(c)).length;
      const mapping = new Map([...fallbacks, ...fake, ...pairs]);
      const { changes } = planDocument(doc, mapping, TARGETS[name]);
      if (!changes.length) continue;
      docs += 1; fields += changes.length;
      if (shown < 6) {
        shown += 1;
        console.log(`  ${name}/${_id}`);
        changes.slice(0, 2).forEach((c) => console.log(`     ${c.path}\n       - ${String(c.from).slice(0, 140)}\n       + ${String(c.to).slice(0, 140)}`));
      }
    }
    console.log(`\nresolved by lightbox pair: ${byPair}   by product image (opt-in): ${byProduct}`);
    console.log(`would change up to ${docs} document(s), ${fields} field(s) — downloads that fail are left untouched`);
    console.log('DRY RUN — nothing downloaded or written. Re-run with --apply.');
    await mongoose.disconnect();
    return;
  }

  if (docsWith.length > MAX) {
    console.error(`✋ ABORT: ${docsWith.length} documents exceeds the --max ${MAX} tripwire.`);
    await mongoose.disconnect(); process.exit(1);
  }

  // ── 2. Rehost (resumable) ─────────────────────────────────────────────────
  const failures = [];
  if (todo.length) {
    const { putObject } = await import('../services/storage/r2Provider.js');
    const { PUBLIC_CACHE_CONTROL } = await import('../services/storage/publicUploads.js');
    const mapOut = fs.openSync(MAP_FILE, 'a');
    let done = 0;
    for (let i = 0; i < todo.length; i += CONCURRENCY) {
      await Promise.all(todo.slice(i, i + CONCURRENCY).map(async (canon) => {
        try {
          const { buf, mime, ext } = await downloadImage(canon, { sourceOrigin: SOURCE_ORIGIN, sourceDir: SOURCE_DIR });
          const key = legacyKeyFor(canon, ext);
          const { url } = await putObject({ body: buf, key, scope: 'public', contentType: mime, cacheControl: PUBLIC_CACHE_CONTROL });
          if (!url) throw new Error('upload returned no public URL');
          map.set(canon, { url, key });
          // Appended the moment it exists: this line is what makes a crash resumable.
          fs.writeSync(mapOut, `${JSON.stringify({ from: canon, to: url, key, bytes: buf.length, at: new Date().toISOString() })}\n`);
          done += 1;
        } catch (err) {
          failures.push({ url: canon, error: err.message });
        }
      }));
      if ((i / CONCURRENCY) % 25 === 0) console.log(`  rehosted ${done}/${todo.length}, failed ${failures.length}`);
      await new Promise((r) => setTimeout(r, 150)); // be gentle with the source
    }
    fs.closeSync(mapOut);
    console.log(`rehosted ${done}, failed ${failures.length}`);
  }
  if (failures.length) {
    const failFile = path.join(MANIFEST_DIR, `wp-content-failures-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(failFile, JSON.stringify(failures, null, 2));
    failures.slice(0, 10).forEach((f) => console.log(`   ✗ ${f.error}  ${f.url}`));
    console.log(`   all failures: ${failFile}`);
  }

  // ── 3. Rewrite ────────────────────────────────────────────────────────────
  const urlMap = new Map([...map].map(([c, v]) => [c, v.url]));
  const keyByUrl = new Map([...map.values()].map((v) => [v.url, v.key]));
  const planned = [];
  for (const { name, _id } of docsWith) {
    if (planned.length >= LIMIT) break;
    // Re-read each document now (not the scan copy): it may have changed.
    const doc = await db.collection(name).findOne({ _id });
    if (!doc) continue;
    const { pairs, fallbacks } = localFor(doc, name === 'orders' ? productImage : null);
    // Precedence: exact local pair > rehosted original > product fallback.
    const mapping = new Map([...fallbacks, ...urlMap, ...pairs]);
    const { sets, changes } = planDocument(doc, mapping, TARGETS[name], (u) => keyByUrl.get(u) || '');
    if (changes.length) planned.push({ collection: name, _id, id: String(_id), slug: doc.slug, sets, changes });
  }
  console.log(`documents to change: ${planned.length}`);
  if (!planned.length) { console.log('Nothing to rewrite.'); await mongoose.disconnect(); return; }

  const manifestPath = path.join(MANIFEST_DIR, `wp-content-rewrite-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
  fs.writeFileSync(manifestPath, `${planned.map((p) => JSON.stringify({ collection: p.collection, id: p.id, slug: p.slug, changes: p.changes })).join('\n')}\n`);
  if (!fs.existsSync(manifestPath) || fs.statSync(manifestPath).size === 0) {
    console.error('✋ ABORT: manifest could not be written. Nothing changed.');
    await mongoose.disconnect(); process.exit(1);
  }
  console.log(`manifest written: ${manifestPath}`);

  let updated = 0; let raced = 0; const failed = [];
  for (const p of planned) {
    // Guard on every OLD value: a field edited since the read is left alone.
    const filter = { _id: p._id };
    for (const c of p.changes) {
      if (c.from === null) filter[c.path] = { $in: [null, ''] };
      else filter[c.path] = c.from;
    }
    try {
      const r = await db.collection(p.collection).updateOne(filter, { $set: p.sets });
      if (r.modifiedCount) updated += 1; else raced += 1;
    } catch (err) {
      failed.push(`${p.collection}/${p.id}: ${err.message}`);
    }
  }

  // ── 4. Revalidate the storefront (HTTP — reachable from here) ─────────────
  try {
    const { revalidateFrontendTags } = await import('../services/frontendRevalidator.js');
    const { productBulkTags, categoryTags, articleTags, promoBannerTags, pressTags } = await import('../utils/nextTags.js');
    const tags = new Set();
    const productSlugs = [];
    for (const p of planned) {
      if (p.collection === 'products' && p.slug) productSlugs.push({ slug: p.slug });
      if (p.collection === 'categories') categoryTags({ slug: p.slug }).forEach((t) => tags.add(t));
      if (p.collection === 'articles') articleTags({ slug: p.slug }).forEach((t) => tags.add(t));
      if (p.collection === 'promobanners') promoBannerTags().forEach((t) => tags.add(t));
      if (p.collection === 'presscoverages') pressTags().forEach((t) => tags.add(t));
    }
    if (productSlugs.length) productBulkTags(productSlugs).forEach((t) => tags.add(t));
    if (tags.size) { console.log(`revalidating ${tags.size} storefront tag(s)…`); await revalidateFrontendTags([...tags]); }
  } catch (err) {
    console.error(`revalidation failed (pages self-heal at TTL): ${err.message}`);
  }

  bar('═');
  console.log(`UPDATED ${updated} of ${planned.length}   skipped (edited mid-run) ${raced}   FAILED ${failed.length}`);
  failed.slice(0, 10).forEach((f) => console.log(`   ✗ ${f}`));
  console.log(`URL map (old → new): ${MAP_FILE}`);
  console.log(`field manifest     : ${manifestPath}`);
  console.log('\nRollback:');
  console.log(`  railway run node scripts/migrate-wp-content-images.js --rollback ${path.relative(process.cwd(), manifestPath)} --apply`);
  console.log('\nNext (operator):');
  console.log('  railway run npm run flush-cache                         # Redis route:* / public:*');
  console.log('  railway run node scripts/generate-image-variants.js --prefix=autobacs/wp-legacy/ --apply  # AVIF/WebP variants');
  console.log('  railway run node scripts/audit-wp-content-refs.js       # expect only failures left');
  bar('═');
  await mongoose.disconnect();
};

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error('[wp-content migrate] fatal:', e); process.exit(1); });
}

export { absolutize };
