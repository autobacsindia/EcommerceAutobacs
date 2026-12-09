/**
 * WordPress `/wp-content/` URL detection and rewriting — pure, no I/O.
 *
 * The apex `autobacsindia.com` still serves WordPress. When it moves to the new
 * storefront every image stored as `autobacsindia.com/wp-content/...` dies. This
 * module is the single definition of "a legacy WordPress asset URL", shared by:
 *   - scripts/audit-wp-content-refs.js       (count what is left)
 *   - scripts/migrate-wp-content-images.js   (rehost + rewrite)
 *   - utils/wpContentGuard.js                (refuse new ones on save)
 * so the three can never disagree about what counts.
 *
 * ── What counts as "ours" ──────────────────────────────────────────────────
 *   https://autobacsindia.com/wp-content/…        (and www., http:, //…)
 *   https://i0.wp.com/autobacsindia.com/wp-content/…   (Jetpack Photon CDN —
 *        it fetches from the apex, so it dies with it)
 *   /wp-content/…   (relative, inside imported blog HTML — resolves against the
 *        apex, so it dies with it too)
 * plus any extra host in WP_LEGACY_HOSTS (comma-separated).
 *
 * `/wp-content/` URLs on OTHER hosts (a third-party blog an article links to)
 * are reported by findWpUrls({ all: true }) but are not ours to rehost: they do
 * not break at our cutover.
 */
import crypto from 'crypto';

export const DEFAULT_LEGACY_HOSTS = ['autobacsindia.com', 'www.autobacsindia.com'];

/** The origin relative `/wp-content/` paths resolve against. */
export const LEGACY_ORIGIN = 'https://autobacsindia.com';

export const legacyHosts = (env = process.env) => {
  const extra = String(env.WP_LEGACY_HOSTS || '')
    .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...DEFAULT_LEGACY_HOSTS, ...extra])];
};

/*
  Absolute (or protocol-relative) URL with /wp-content/ in the path, OR a bare
  root-relative /wp-content/ path that follows a quote, `(`, `=` or whitespace
  (src="/wp-content/…", url(/wp-content/…), srcset entries).
  Stops at whitespace, quotes, angle brackets, parens and backslashes — the
  characters that end a URL inside HTML, CSS or JSON.
*/
const URL_RE = /(?:https?:)?\/\/[a-z0-9.-]+(?::\d+)?\/(?:[^\s"'<>()\\]*?\/)?wp-content\/[^\s"'<>()\\]+|(?<=^|["'(=\s,])\/wp-content\/[^\s"'<>()\\]+/gi;

/** Trailing punctuation that is sentence/list text, not part of the URL. */
const trimTail = (u) => u.replace(/[.,;:!?]+$/, '').replace(/&quot;?$/, '');

/** Absolute https URL for a match (relative and protocol-relative resolved). */
export const absolutize = (u) => {
  if (u.startsWith('//')) return `https:${u}`;
  if (u.startsWith('/')) return `${LEGACY_ORIGIN}${u}`;
  return u;
};

/**
 * Is this URL a legacy asset on one of OUR WordPress hosts?
 * @param {string} raw a match from findWpUrls (may be relative)
 */
export const isOurWpUrl = (raw, hosts = legacyHosts()) => {
  let url;
  try { url = new URL(absolutize(raw)); } catch { return false; }
  const host = url.host.toLowerCase();
  if (!url.pathname.includes('/wp-content/')) return false;
  if (hosts.includes(host)) return url.pathname.startsWith('/wp-content/');
  // Jetpack Photon: i0.wp.com/<our-host>/wp-content/…
  if (/^i\d\.wp\.com$/.test(host)) {
    const first = url.pathname.split('/')[1]?.toLowerCase();
    return hosts.includes(first);
  }
  return false;
};

/**
 * Every wp-content URL inside a string, in order of appearance, de-duplicated.
 * @param {string} s
 * @param {{ all?: boolean }} [opts] all=true also returns third-party hosts
 * @returns {string[]} the URLs exactly as spelled in `s` (so they can be replaced)
 */
export const findWpUrls = (s, { all = false, hosts = legacyHosts() } = {}) => {
  if (typeof s !== 'string' || !s.includes('wp-content')) return [];
  const out = new Set();
  for (const m of s.matchAll(URL_RE)) {
    const u = trimTail(m[0]);
    if (all || isOurWpUrl(u, hosts)) out.add(u);
  }
  return [...out];
};

/** Does this value (any JSON-ish shape) contain one of OUR wp-content URLs? */
export const collectWpUrls = (node, hosts = legacyHosts(), acc = new Set()) => {
  if (typeof node === 'string') { findWpUrls(node, { hosts }).forEach((u) => acc.add(absolutize(u))); return acc; }
  if (node === null || typeof node !== 'object' || node instanceof Date || Buffer.isBuffer(node) || node._bsontype) return acc;
  const vals = Array.isArray(node) ? node : Object.values(node);
  for (const v of vals) collectWpUrls(v, hosts, acc);
  return acc;
};

/**
 * Canonical source URL used as the dedupe key: absolute, https, fragment
 * dropped, Jetpack Photon unwrapped to the origin file it proxies (its own
 * query string is resize params, not part of the file).
 */
export const canonicalSource = (raw) => {
  const url = new URL(absolutize(raw));
  url.hash = '';
  url.protocol = 'https:';
  if (/^i\d\.wp\.com$/i.test(url.host)) {
    const [, host, ...rest] = url.pathname.split('/');
    return `https://${host.toLowerCase()}/${rest.join('/')}`;
  }
  url.host = url.host.toLowerCase().replace(/^www\./, '');
  return url.toString();
};

const SAFE_SEGMENT = /[^a-z0-9._-]+/g;

/**
 * Stable, deduplicated object key for a legacy URL.
 *
 * Deterministic from the canonical source URL, so a re-run (or a resumed run)
 * writes the SAME key and never creates a second copy; the same file referenced
 * from fifty products is uploaded once. The original basename is kept after the
 * hash so a human can tell what the object is.
 *
 *   https://autobacsindia.com/wp-content/uploads/2023/05/Mat Front-300x200.jpg
 *     → autobacs/wp-legacy/2023/05/<hash16>-mat-front-300x200.jpg
 *
 * @param {string} raw  source URL as found
 * @param {string} ext  extension of the VERIFIED content type (not the URL's)
 */
export const legacyKeyFor = (raw, ext) => {
  const canon = canonicalSource(raw);
  const hash = crypto.createHash('sha256').update(canon).digest('hex').slice(0, 16);
  const { pathname } = new URL(canon);
  const ym = pathname.match(/\/uploads\/(\d{4})\/(\d{2})\//);
  let base = decodeURIComponent(pathname.split('/').pop() || 'image').toLowerCase();
  base = base.replace(/\.[a-z0-9]{1,5}$/, '').replace(SAFE_SEGMENT, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'image';
  const folder = ym ? `autobacs/wp-legacy/${ym[1]}/${ym[2]}` : 'autobacs/wp-legacy/misc';
  return `${folder}/${hash}-${base}.${ext}`;
};

/**
 * Replace every legacy URL in a string using a mapping canonicalSource → newUrl.
 * URLs without a mapping are left exactly as they are (never guessed).
 *
 * @param {string} s
 * @param {Map<string,string>} mapping keyed by canonicalSource()
 * @returns {{ value: string, replaced: number, missing: string[] }}
 */
export const rewriteWpUrls = (s, mapping, hosts = legacyHosts()) => {
  const found = findWpUrls(s, { hosts });
  if (!found.length) return { value: s, replaced: 0, missing: [] };
  // Longest first so a URL that is a prefix of another is not replaced inside it.
  const ordered = [...found].sort((a, b) => b.length - a.length);
  const tokens = new Map();
  let value = s;
  let replaced = 0;
  const missing = [];
  ordered.forEach((u, i) => {
    let canon;
    try { canon = canonicalSource(u); } catch { missing.push(u); return; }
    const next = mapping.get(canon);
    if (!next) { missing.push(u); return; }
    // Two-phase via placeholders so a replacement never gets re-matched.
    const token = `\u0000WPREPL${i}\u0000`;
    const parts = value.split(u);
    replaced += parts.length - 1;
    value = parts.join(token);
    tokens.set(token, next);
  });
  for (const [token, next] of tokens) value = value.split(token).join(next);
  return { value, replaced, missing };
};

/**
 * Identify an image from its leading bytes. Returns null for anything that is
 * not a raster image we serve — SVG (can carry script), HTML error pages
 * served with a 200, PDFs etc. are all rejected (fail closed).
 * @returns {{ mime: string, ext: string } | null}
 */
export const sniffImage = (buf) => {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const tag = (at) => buf.slice(at, at + 4).toString('latin1');
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (tag(0).startsWith('GIF8')) return { mime: 'image/gif', ext: 'gif' };
  if (tag(4) === 'ftyp' && ['avif', 'avis'].includes(tag(8))) return { mime: 'image/avif', ext: 'avif' };
  return null;
};

export default {
  findWpUrls, isOurWpUrl, collectWpUrls, canonicalSource, legacyKeyFor, rewriteWpUrls, sniffImage, absolutize, legacyHosts,
};
