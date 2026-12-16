/**
 * The home "Find an installer" card used `linear-gradient(var(--g-50), var(--card))`
 * as its whole background. The festive themes make --g-50 translucent, so under
 * Christmas the dark page showed through and the text faded into grey. The card
 * must always end on a solid --card layer.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { renderToStaticMarkup } from 'react-dom/server';
import InstallerHomeSection from './InstallerHomeSection';

const CSS = readFileSync(join(__dirname, 'installers.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const declsFor = (selector: string) =>
  [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(',').some((s) => s.trim() === selector))
    .map((m) => m[2]);

describe('installer home card', () => {
  it('paints its background on a solid card colour (last layer is var(--card))', () => {
    const backgrounds = declsFor('.sh-theme .if-home')
      .flatMap((d) => [...d.matchAll(/background:\s*([^;]+);?/g)].map((m) => m[1].trim()));
    expect(backgrounds.length).toBeGreaterThan(0);
    for (const bg of backgrounds) expect(bg).toMatch(/var\(--card\)$/);
  });

  it('renders the heading, the three stats and the link to /installers', () => {
    const html = renderToStaticMarkup(InstallerHomeSection());
    expect(html).toContain('Find an installer near you');
    for (const t of ['All India', '1 tap', 'Near me']) expect(html).toContain(t);
    expect(html).toContain('href="/installers"');
  });
});
