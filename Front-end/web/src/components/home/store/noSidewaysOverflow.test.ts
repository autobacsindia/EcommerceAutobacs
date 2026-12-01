/**
 * The Christmas pine corners in the header sat at `right: -6px`. The header is
 * full-width and does not clip its children, so the right bough stuck 6px past the
 * screen edge and every desktop page (≥769px) got a sideways scroll. This pins that
 * no header decoration is pushed past the right edge again.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const CSS = readFileSync(join(__dirname, 'store.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rulesFor = (needle: string) =>
  [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].includes(needle))
    .map((m) => `${m[1].trim()} { ${m[2].trim()} }`);

describe('header decorations stay inside the page width', () => {
  it('the Christmas pine corners exist (guards the selector below)', () => {
    expect(rulesFor('.xmc-corner-r').length).toBeGreaterThan(0);
  });

  it('the pine corners never use a negative right offset', () => {
    for (const rule of rulesFor('.xmc-corner')) {
      expect(rule).not.toMatch(/(^|[;{\s])right:\s*-/);
    }
  });
});
