/**
 * utils/wpContentUrls.js — the one definition of "a legacy WordPress image URL".
 *
 * The apex now serves the new storefront and answers 410 for /wp-content/, so
 * every such URL left in the database is a broken image. The audit, the
 * migration and the save guard all use this module; if it misses a spelling,
 * all three miss it together.
 */
import {
  findWpUrls, isOurWpUrl, canonicalSource, legacyKeyFor, rewriteWpUrls, sniffImage, collectWpUrls, legacyHosts,
} from '../../../utils/wpContentUrls.js';

const A = 'https://autobacsindia.com/wp-content/uploads/2024/04/Thar-Clamp3.jpg';

describe('findWpUrls', () => {
  test('whole-value URL', () => {
    expect(findWpUrls(A)).toEqual([A]);
  });

  test('www., http: and protocol-relative spellings are ours', () => {
    const s = 'http://www.autobacsindia.com/wp-content/uploads/a.png and //autobacsindia.com/wp-content/uploads/b.png';
    expect(findWpUrls(s)).toEqual([
      'http://www.autobacsindia.com/wp-content/uploads/a.png',
      '//autobacsindia.com/wp-content/uploads/b.png',
    ]);
  });

  test('relative /wp-content/ paths inside HTML are ours (they resolve against the apex)', () => {
    const html = '<img src="/wp-content/uploads/2023/01/x.jpg"><div style="background:url(/wp-content/uploads/y.png)">';
    expect(findWpUrls(html)).toEqual(['/wp-content/uploads/2023/01/x.jpg', '/wp-content/uploads/y.png']);
  });

  test('every srcset candidate is found, without the width descriptor or comma', () => {
    const html = `<img srcset="${A} 1024w, https://autobacsindia.com/wp-content/uploads/2024/04/Thar-Clamp3-300x200.jpg 300w,">`;
    expect(findWpUrls(html)).toEqual([A, 'https://autobacsindia.com/wp-content/uploads/2024/04/Thar-Clamp3-300x200.jpg']);
  });

  test('Jetpack Photon URLs that proxy our apex are ours', () => {
    const u = 'https://i0.wp.com/autobacsindia.com/wp-content/uploads/a.jpg?resize=300%2C200';
    expect(findWpUrls(u)).toEqual([u]);
  });

  test('third-party WordPress sites are NOT ours, but `all` reports them', () => {
    const s = 'https://someblog.com/wp-content/uploads/a.jpg https://i0.wp.com/someblog.com/wp-content/b.jpg';
    expect(findWpUrls(s)).toEqual([]);
    expect(findWpUrls(s, { all: true })).toHaveLength(2);
  });

  test('a path that merely mentions wp-content elsewhere is not a match', () => {
    expect(findWpUrls('https://autobacsindia.com/blog/why-wp-content-matters')).toEqual([]);
    expect(findWpUrls('https://img.autobacsindia.com/autobacs/products/x/img-0.jpg')).toEqual([]);
  });

  test('extra hosts come from WP_LEGACY_HOSTS', () => {
    const hosts = legacyHosts({ WP_LEGACY_HOSTS: 'shop.autobacsindia.com, ' });
    expect(isOurWpUrl('https://shop.autobacsindia.com/wp-content/a.jpg', hosts)).toBe(true);
    expect(isOurWpUrl('https://shop.autobacsindia.com/wp-content/a.jpg')).toBe(false);
  });

  test('non-strings and empty input', () => {
    expect(findWpUrls(null)).toEqual([]);
    expect(findWpUrls('')).toEqual([]);
  });
});

describe('canonicalSource / legacyKeyFor — one object per file', () => {
  test('every spelling of one file canonicalises the same', () => {
    const spellings = [
      A, A.replace('https:', 'http:'), A.replace('https://', 'https://www.'), A.replace('https:', ''),
      '/wp-content/uploads/2024/04/Thar-Clamp3.jpg', `${A}#frag`,
      'https://i0.wp.com/autobacsindia.com/wp-content/uploads/2024/04/Thar-Clamp3.jpg?w=300',
    ];
    expect(new Set(spellings.map(canonicalSource)).size).toBe(1);
  });

  test('key is stable, dated, readable and uses the VERIFIED extension', () => {
    const k = legacyKeyFor(A, 'jpg');
    expect(k).toBe(legacyKeyFor(A.replace('https://', 'https://www.'), 'jpg'));
    expect(k).toMatch(/^autobacs\/wp-legacy\/2024\/04\/[0-9a-f]{16}-thar-clamp3\.jpg$/);
    expect(legacyKeyFor('https://autobacsindia.com/wp-content/uploads/2024/10/x.png', 'webp')).toMatch(/-x\.webp$/);
  });

  test('different files get different keys even with the same name', () => {
    expect(legacyKeyFor('https://autobacsindia.com/wp-content/uploads/2024/04/a.jpg', 'jpg'))
      .not.toBe(legacyKeyFor('https://autobacsindia.com/wp-content/uploads/2024/05/a.jpg', 'jpg'));
  });

  test('awkward names are made key-safe', () => {
    const k = legacyKeyFor('https://autobacsindia.com/wp-content/plugins/x/My%20Photo%20(1).JPG', 'jpg');
    expect(k).toMatch(/^autobacs\/wp-legacy\/misc\/[0-9a-f]{16}-my-photo-1\.jpg$/);
    expect(k).not.toMatch(/\s|\(|%/);
  });
});

describe('rewriteWpUrls', () => {
  const map = new Map([[canonicalSource(A), 'https://img.autobacsindia.com/autobacs/wp-legacy/2024/04/h-thar.jpg']]);

  test('whole value', () => {
    expect(rewriteWpUrls(A, map)).toEqual({ value: 'https://img.autobacsindia.com/autobacs/wp-legacy/2024/04/h-thar.jpg', replaced: 1, missing: [] });
  });

  test('inline blog HTML: lightbox href, src, srcset and relative spellings all move; the rest is byte-identical', () => {
    const html = [
      '<p>Intro “quotes” &amp; text.</p>',
      `<figure class="wp-block-image"><a href="${A}"><img src="/wp-content/uploads/2024/04/Thar-Clamp3.jpg"`,
      ` srcset="${A} 1024w, https://autobacsindia.com/wp-content/uploads/2024/04/other-300x200.jpg 300w" alt="Thar"></a></figure>`,
    ].join('');
    const { value, replaced, missing } = rewriteWpUrls(html, map);
    const R = 'https://img.autobacsindia.com/autobacs/wp-legacy/2024/04/h-thar.jpg';
    expect(replaced).toBe(3);
    expect(missing).toEqual(['https://autobacsindia.com/wp-content/uploads/2024/04/other-300x200.jpg']);
    expect(value).toBe([
      '<p>Intro “quotes” &amp; text.</p>',
      `<figure class="wp-block-image"><a href="${R}"><img src="${R}"`,
      ` srcset="${R} 1024w, https://autobacsindia.com/wp-content/uploads/2024/04/other-300x200.jpg 300w" alt="Thar"></a></figure>`,
    ].join(''));
  });

  test('an unmapped URL is left exactly as it is — never guessed', () => {
    const s = 'x https://autobacsindia.com/wp-content/uploads/none.jpg y';
    expect(rewriteWpUrls(s, map)).toEqual({ value: s, replaced: 0, missing: ['https://autobacsindia.com/wp-content/uploads/none.jpg'] });
  });

  test('a URL that is a prefix of another does not corrupt the longer one', () => {
    const short = 'https://autobacsindia.com/wp-content/uploads/a.jpg';
    const long = 'https://autobacsindia.com/wp-content/uploads/a.jpg.webp';
    const m = new Map([[canonicalSource(short), 'R/short'], [canonicalSource(long), 'R/long']]);
    expect(rewriteWpUrls(`${short} ${long}`, m).value).toBe('R/short R/long');
  });

  test('re-running on the output changes nothing (idempotent)', () => {
    const once = rewriteWpUrls(`<img src="${A}">`, map).value;
    expect(rewriteWpUrls(once, map)).toEqual({ value: once, replaced: 0, missing: [] });
  });
});

describe('collectWpUrls', () => {
  test('walks nested objects and arrays, ignoring third-party hosts', () => {
    const doc = { images: [{ url: A }, { url: 'https://img.autobacsindia.com/x.jpg' }], seo: { og: ['https://x.com/wp-content/a.jpg'] }, n: 5, d: new Date() };
    expect([...collectWpUrls(doc)]).toEqual([A]);
  });
});

describe('sniffImage — downloaded bytes are untrusted', () => {
  const pad = (b) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]);
  test.each([
    ['jpeg', [0xff, 0xd8, 0xff, 0xe0], 'jpg'],
    ['png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'png'],
    ['webp', [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')], 'webp'],
    ['gif', [...Buffer.from('GIF89a')], 'gif'],
  ])('%s', (_n, bytes, ext) => expect(sniffImage(pad(bytes))?.ext).toBe(ext));

  test.each([
    ['an HTML error page', '<!DOCTYPE html><html>403</html>'],
    ['an SVG (can carry script)', '<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'],
    ['a PDF', '%PDF-1.7 ......'],
  ])('rejects %s', (_n, text) => expect(sniffImage(Buffer.from(text))).toBeNull());

  test('rejects tiny and non-buffer input', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8]))).toBeNull();
    expect(sniffImage('not a buffer')).toBeNull();
  });
});
