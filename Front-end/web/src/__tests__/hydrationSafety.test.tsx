/**
 * Guards against React error #418 ("Hydration failed"): the server's HTML must be
 * exactly what the browser renders first.
 *
 * Two causes found on the Website errors page (Nov–Dec 2026):
 *  1. iPhone browsers rewrite numbers/dates into links before React starts
 *     (/products, iPhone only) — the root layout must switch that off.
 *  2. A clock read during render: the server and the phone disagree by seconds.
 *
 * `hydrationErrors` is the reusable check: render on a "server" clock, hydrate on a
 * later "browser" clock, and fail on any hydration error. Add a component here when
 * it shows something time- or device-dependent.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { act } from 'react';
import SaleCountdown from '@/components/products/SaleCountdown';

const SERVER_NOW = Date.UTC(2026, 11, 9, 6, 0, 0);
/** A phone's clock a few seconds (and a page download) behind the server's. */
const BROWSER_NOW = SERVER_NOW + 3_500;

async function hydrationErrors(element: React.ReactElement): Promise<unknown[]> {
  const spy = jest.spyOn(Date, 'now').mockReturnValue(SERVER_NOW);
  const html = renderToString(element);
  spy.mockReturnValue(BROWSER_NOW);

  const container = document.createElement('div');
  container.innerHTML = html;
  document.body.appendChild(container);
  const errors: unknown[] = [];
  const consoleError = jest.spyOn(console, 'error').mockImplementation((...args) => {
    if (/hydrat/i.test(String(args[0]))) errors.push(args[0]);
  });
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, element, {
        onRecoverableError: (err) => errors.push(err),
      });
    });
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    consoleError.mockRestore();
    spy.mockRestore();
  }
  return errors;
}

describe('hydration safety', () => {
  beforeEach(() => jest.useRealTimers());

  it('SaleCountdown: a running sale hydrates although the clocks differ', async () => {
    const endsAt = new Date(SERVER_NOW + 2 * 86_400_000 + 3_723_000).toISOString();
    expect(await hydrationErrors(<SaleCountdown saleEndsAt={endsAt} />)).toEqual([]);
  });

  it('SaleCountdown: the check itself catches a clock printed during render', async () => {
    // Proves the helper is not vacuous: the old SaleCountdown did exactly this.
    function ClockInRender() {
      return <span>{Math.floor(Date.now() / 1000)}</span>;
    }
    expect((await hydrationErrors(<ClockInRender />)).length).toBeGreaterThan(0);
  });

  it('root layout tells iPhone browsers not to turn numbers, dates and addresses into links', () => {
    // Read as source: importing the layout pulls in next/font, which jest cannot run.
    const layout = fs.readFileSync(path.join(__dirname, '..', 'app', 'layout.tsx'), 'utf8');
    expect(layout).toMatch(
      /formatDetection:\s*\{\s*telephone:\s*false,\s*date:\s*false,\s*address:\s*false,\s*email:\s*false\s*\}/,
    );
  });
});
