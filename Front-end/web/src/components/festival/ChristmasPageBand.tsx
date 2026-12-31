'use client';

import { useFestivalChrome } from './FestivalThemeContext';
import { PineRun } from './ChristmasArt';

/**
 * A slim festive band for the shopping pages that have no store page header — cart,
 * checkout, account, orders, wishlist — so the Christmas look runs through the whole
 * store (owner, 2026-12-01). Words only, never an offer or a number: what the
 * shopper saves is shown by the order summary, from the server.
 *
 * Christmas and New Year (its own midnight band) only, and only while the admin theme is live (checkout included, via the
 * calm chrome flag). The flag comes from the server render, so the band is in the
 * first HTML and never pushes the page down after load (CLS).
 */
export default function ChristmasPageBand({ className = '' }: { className?: string }) {
  const tokens = useFestivalChrome();
  if (tokens?.style === 'newyear') {
    return (
      <div className={`nyc-band ${className}`} data-testid="newyear-band">
        <p className="nyc-band-text">{tokens.home.wishTitle}</p>
      </div>
    );
  }
  if (tokens?.style !== 'christmas') return null;
  return (
    <div className={`xmc-band ${className}`} data-testid="christmas-band">
      <PineRun className="xmc-band-pine xmc-band-pine-l" />
      <p className="xmc-band-text">
        <span aria-hidden="true">🎄 </span>
        {tokens.home.wishTitle}
        <span aria-hidden="true"> 🎁</span>
      </p>
      <PineRun className="xmc-band-pine xmc-band-pine-r" flip />
    </div>
  );
}
