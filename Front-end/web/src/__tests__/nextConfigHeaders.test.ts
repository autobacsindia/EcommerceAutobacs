/**
 * @jest-environment node
 *
 * Regression: "SyntaxError: Invalid or unexpected token" from /ingest/static/web-vitals.js
 * (176 reports on the Website errors page, Nov 2026).
 *
 * /ingest/* is an EXTERNAL rewrite to PostHog. Vercel's edge cache stores one copy per
 * URL in whatever compression the first browser asked for and replays it to everyone,
 * ignoring their Accept-Encoding — so a browser that cannot unpack that copy executes
 * compressed bytes. These responses must never be cached at the edge.
 */
import nextConfig from '../../next.config';

type Header = { key: string; value: string };
type Rule = { source: string; headers: Header[] };

async function rules(): Promise<Rule[]> {
  if (typeof nextConfig.headers !== 'function') throw new Error('next.config has no headers()');
  return (await nextConfig.headers()) as Rule[];
}

/** Rules whose source pattern covers this PostHog-proxied path. */
async function rulesFor(path: string): Promise<Rule[]> {
  return (await rules()).filter((r) => {
    const prefix = r.source.replace(/\/:path\*$/, '').replace(/\(\.\*\)$/, '');
    return r.source.includes(':path*') ? path.startsWith(`${prefix}/`) : r.source === path;
  });
}

describe('next.config headers — PostHog proxy (/ingest/*)', () => {
  it.each(['/ingest/static/web-vitals.js', '/ingest/static/surveys.js', '/ingest/static/array.js', '/ingest/e/'])(
    '%s is never stored by the Vercel edge (no s-maxage, edge cache off)',
    async (path) => {
      const headers = (await rulesFor(path)).flatMap((r) => r.headers);
      for (const h of headers) {
        if (/^(cache-control|cdn-cache-control)$/i.test(h.key)) {
          expect(h.value).not.toMatch(/s-maxage/i);
        }
        if (/^cdn-cache-control$/i.test(h.key)) expect(h.value).toMatch(/no-store|private/i);
      }
      const staticFile = path.startsWith('/ingest/static/');
      if (staticFile) {
        const edge = headers.find((h) => /^vercel-cdn-cache-control$/i.test(h.key));
        expect(edge?.value).toBe('no-store');
      }
    },
  );

  it('still lets the browser cache the PostHog scripts (its own cache honours its own encoding)', async () => {
    const headers = (await rulesFor('/ingest/static/web-vitals.js')).flatMap((r) => r.headers);
    const cc = headers.find((h) => /^cache-control$/i.test(h.key));
    expect(cc?.value).toMatch(/max-age=\d+/);
  });
});
