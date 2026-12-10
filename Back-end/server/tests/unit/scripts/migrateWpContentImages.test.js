/**
 * scripts/migrate-wp-content-images.js — planning, resolution and download
 * safety. The CLI itself is not run (it would connect to whatever cluster the
 * environment names); its pure pieces are exported and tested here.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  planDocument, sourcesIn, pairedLightboxCopies, orderLineFallbacks, primaryImageOf, downloadImage, TARGETS,
} from '../../../scripts/migrate-wp-content-images.js';
import { canonicalSource } from '../../../utils/wpContentUrls.js';

const WP = (p) => `https://autobacsindia.com/wp-content/uploads/${p}`;
const R2 = (p) => `https://img.autobacsindia.com/${p}`;

describe('planDocument', () => {
  const map = new Map([
    [canonicalSource(WP('2024/04/a.jpg')), R2('autobacs/wp-legacy/2024/04/h-a.jpg')],
    [canonicalSource(WP('2024/04/b.jpg')), R2('autobacs/wp-legacy/2024/04/h-b.jpg')],
  ]);
  const keyFor = (u) => u.replace('https://img.autobacsindia.com/', '');

  test('product image rows move AND get the delete handle Product requires', () => {
    const doc = { _id: 1, images: [{ url: WP('2024/04/a.jpg'), alt: 'x' }, { url: R2('autobacs/products/1/img-0.jpg'), public_id: 'autobacs/products/1/img-0.jpg' }] };
    const { sets } = planDocument(doc, map, null, keyFor);
    expect(sets).toEqual({
      'images.0.url': R2('autobacs/wp-legacy/2024/04/h-a.jpg'),
      'images.0.public_id': 'autobacs/wp-legacy/2024/04/h-a.jpg',
    });
  });

  test('never overwrites a real delete handle', () => {
    const doc = { images: [{ url: WP('2024/04/a.jpg'), public_id: 'autobacs/products/1/keep.jpg' }] };
    expect(planDocument(doc, map, null, keyFor).sets).toEqual({ 'images.0.url': R2('autobacs/wp-legacy/2024/04/h-a.jpg') });
  });

  test('arrays of URL strings, nested objects and inline HTML', () => {
    const doc = {
      gallery: [WP('2024/04/a.jpg'), 'https://img.autobacsindia.com/x.jpg'],
      seo: { ogImage: WP('2024/04/b.jpg') },
      content: `<p>hi</p><a href="${WP('2024/04/a.jpg')}"><img src="${WP('2024/04/b.jpg')}"></a>`,
    };
    const { sets } = planDocument(doc, map);
    expect(sets['gallery.0']).toBe(R2('autobacs/wp-legacy/2024/04/h-a.jpg'));
    expect(sets['seo.ogImage']).toBe(R2('autobacs/wp-legacy/2024/04/h-b.jpg'));
    expect(sets.content).toBe(`<p>hi</p><a href="${R2('autobacs/wp-legacy/2024/04/h-a.jpg')}"><img src="${R2('autobacs/wp-legacy/2024/04/h-b.jpg')}"></a>`);
    expect(Object.keys(sets)).toHaveLength(3);
  });

  test('orders: ONLY items[] is touched — an order is a financial record', () => {
    const order = { items: [{ name: 'Clamp', price: 5490, image: WP('2024/04/a.jpg') }], notes: WP('2024/04/b.jpg') };
    const { sets } = planDocument(order, map, TARGETS.orders);
    expect(sets).toEqual({ 'items.0.image': R2('autobacs/wp-legacy/2024/04/h-a.jpg') });
  });

  test('unresolved URLs are reported and left alone', () => {
    const { sets, missing } = planDocument({ img: WP('2020/01/gone.jpg') }, map);
    expect(sets).toEqual({});
    expect(missing).toEqual([WP('2020/01/gone.jpg')]);
  });

  test('a clean document plans nothing (re-run is a no-op)', () => {
    expect(planDocument({ images: [{ url: R2('a.jpg') }] }, map).changes).toEqual([]);
  });
});

describe('sourcesIn', () => {
  test('dedupes spellings of one file and respects allowed roots', () => {
    const doc = { a: WP('x.jpg'), b: `<img src="/wp-content/uploads/x.jpg">`, items: [{ image: WP('y.jpg') }] };
    expect([...sourcesIn(doc).keys()]).toHaveLength(2);
    expect([...sourcesIn(doc, ['items']).keys()]).toEqual([canonicalSource(WP('y.jpg'))]);
  });
});

describe('pairedLightboxCopies — the shape the two live blog posts have', () => {
  test('a dead lightbox link maps to the already-rehosted image it wraps', () => {
    const html = `<figure class="wp-block-image size-large"><a href="${WP('2026/05/blog-thar.jpg.jpeg')}"><img loading="lazy" decoding="async" width="1024" height="571" src="${R2('autobacs/articles/6a/img-0.jpg')}" alt=""></a></figure>`;
    const pairs = pairedLightboxCopies(html);
    expect([...pairs]).toEqual([[canonicalSource(WP('2026/05/blog-thar.jpg.jpeg')), R2('autobacs/articles/6a/img-0.jpg')]]);
    const { sets } = planDocument({ content: html }, pairs);
    expect(sets.content).not.toContain('wp-content');
    expect(sets.content).toContain(`<a href="${R2('autobacs/articles/6a/img-0.jpg')}">`);
  });

  test('no pair when the wrapped image is itself on WordPress, or not https', () => {
    expect(pairedLightboxCopies(`<a href="${WP('a.jpg')}"><img src="${WP('a-300x200.jpg')}"></a>`).size).toBe(0);
    expect(pairedLightboxCopies(`<a href="${WP('a.jpg')}"><img src="data:image/png;base64,xx"></a>`).size).toBe(0);
  });
});

describe('orderLineFallbacks (opt-in)', () => {
  const productImage = new Map([['p1', R2('autobacs/products/p1/img-0.jpg')], ['p3', WP('still-wp.jpg')]]);
  test('uses the linked product image; skips lines with no product or no hosted image', () => {
    const order = { items: [
      { product: 'p1', image: WP('2024/04/a.jpg') },
      { image: WP('2024/04/b.jpg') },
      { product: 'p2', image: WP('2024/04/c.jpg') },
      { product: 'p3', image: WP('2024/04/d.jpg') },
    ] };
    expect([...orderLineFallbacks(order, productImage)]).toEqual([[canonicalSource(WP('2024/04/a.jpg')), R2('autobacs/products/p1/img-0.jpg')]]);
  });

  test('primaryImageOf prefers the primary image', () => {
    expect(primaryImageOf({ images: [{ url: 'a' }, { url: 'b', isPrimary: true }] })).toBe('b');
    expect(primaryImageOf({ images: [] })).toBe('');
    expect(primaryImageOf(null)).toBe('');
  });
});

describe('downloadImage — the source is untrusted', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
  const res = (status, body = Buffer.alloc(0), headers = {}) => ({
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    body: (async function* gen() { yield body; }()),
  });
  const once = (r) => async () => r;

  test('accepts a real JPEG', async () => {
    const out = await downloadImage(WP('a.jpg'), { fetchImpl: once(res(200, JPEG, { 'content-type': 'image/jpeg' })) });
    expect(out).toMatchObject({ mime: 'image/jpeg', ext: 'jpg' });
  });

  test('extension comes from the BYTES, not the URL or header', async () => {
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
    const out = await downloadImage(WP('a.jpg'), { fetchImpl: once(res(200, PNG, { 'content-type': 'image/jpeg' })) });
    expect(out.ext).toBe('png');
  });

  test.each([
    ['a 410 from the new storefront', res(410, Buffer.from('gone'), { 'content-type': 'text/plain' }), /HTTP 410/],
    ['an HTML page served as 200', res(200, Buffer.from('<html>'), { 'content-type': 'text/html' }), /not an image/],
    ['HTML bytes claiming to be an image', res(200, Buffer.from('<html><script>x</script></html>'), { 'content-type': 'image/jpeg' }), /bytes are not/],
    ['a declared size over the cap', res(200, JPEG, { 'content-type': 'image/jpeg', 'content-length': '99999999' }), /too large/],
  ])('rejects %s', async (_n, r, err) => {
    await expect(downloadImage(WP('a.jpg'), { fetchImpl: once(r) })).rejects.toThrow(err);
  });

  test('a body that grows past the cap is cut off even without content-length', async () => {
    await expect(downloadImage(WP('a.jpg'), { maxBytes: 10, fetchImpl: once(res(200, JPEG, { 'content-type': 'image/jpeg' })) })).rejects.toThrow(/too large/);
  });

  test('redirects are followed only to our hosts', async () => {
    let n = 0;
    const fetchImpl = async () => (n++ === 0 ? res(302, undefined, { location: 'https://evil.example.com/x.jpg' }) : res(200, JPEG, { 'content-type': 'image/jpeg' }));
    await expect(downloadImage(WP('a.jpg'), { fetchImpl })).rejects.toThrow(/redirect off our hosts/);
  });

  test('--source-origin fetches the same path from the old server', async () => {
    const seen = [];
    const fetchImpl = async (u) => { seen.push(u); return res(200, JPEG, { 'content-type': 'image/jpeg' }); };
    await downloadImage(canonicalSource(WP('2024/04/a.jpg')), { fetchImpl, sourceOrigin: 'https://old-wp.example.net' });
    expect(seen).toEqual(['https://old-wp.example.net/wp-content/uploads/2024/04/a.jpg']);
  });

  describe('--source-dir (a backup of wp-content)', () => {
    let dir;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wpbak-'));
      fs.mkdirSync(path.join(dir, 'uploads/2024/04'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'uploads/2024/04/a.jpg'), JPEG);
      fs.writeFileSync(path.join(dir, 'uploads/2024/04/fake.jpg'), '<?php echo 1;');
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    test('reads the file by its path', async () => {
      expect((await downloadImage(canonicalSource(WP('2024/04/a.jpg')), { sourceDir: dir })).ext).toBe('jpg');
    });
    test('rejects non-image bytes and missing files', async () => {
      await expect(downloadImage(canonicalSource(WP('2024/04/fake.jpg')), { sourceDir: dir })).rejects.toThrow(/bytes are not/);
      await expect(downloadImage(canonicalSource(WP('2024/04/none.jpg')), { sourceDir: dir })).rejects.toThrow(/not in --source-dir/);
    });
    test('a path cannot escape the backup folder', async () => {
      await expect(downloadImage('https://autobacsindia.com/wp-content/..%2F..%2F..%2Fetc%2Fpasswd', { sourceDir: dir })).rejects.toThrow(/escapes|not in/);
    });
  });
});
