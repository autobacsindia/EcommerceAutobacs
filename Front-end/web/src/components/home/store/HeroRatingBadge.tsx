'use client';

/**
 * The small star-rating pill in the home page hero: "★★★★★ 5.0". The whole pill
 * is one link that glides down to the Customer reviews section.
 *
 * ── What it shows, and why so little ────────────────────────────────────────
 * The owner asked for the rating only — no review count, not even for screen
 * readers — so it stays a quiet hint beside the hero's real content rather than
 * a second headline. The figure is the site-wide average from our own review
 * system (`toReviewSummary`), never Google's and never hardcoded. With no
 * summary (fewer than MIN_SUMMARY_REVIEWS) or no reviews section to land on,
 * it renders nothing: a badge that points at nothing, or at a made-up score, is
 * worse than no badge.
 *
 * ── Why a real link ─────────────────────────────────────────────────────────
 * `href="#reviews"` works with no JavaScript at all (an instant jump). The click
 * handler only upgrades that to a smooth scroll — instant for visitors who ask
 * for reduced motion — and moves keyboard focus to the section, so the next Tab
 * continues from the reviews instead of from the top of the page.
 *
 * ── Why it never shifts the page ────────────────────────────────────────────
 * It is server-rendered from the same data as the page, at a fixed height, so
 * nothing moves when it appears (CLS 0). No images, no fetch, no library.
 */
import type { MouseEvent } from 'react';
import { Stars } from './ProductTile';
import type { StoreReviewSummary } from './storeData';

/** The id the Customer reviews section carries (ReviewStrip). */
export const REVIEWS_ANCHOR = 'reviews';

export function ratingLabel(average: number): string {
  return `Rated ${average.toFixed(1)} out of 5 — see customer reviews`;
}

export default function HeroRatingBadge({
  summary,
  className,
}: {
  summary?: StoreReviewSummary | null;
  className?: string;
}) {
  if (!summary) return null;
  const { average } = summary;

  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    // Let the browser handle new-tab / new-window clicks as a normal link.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = document.getElementById(REVIEWS_ANCHOR);
    if (!target) return; // fall back to the plain anchor jump
    e.preventDefault();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  };

  return (
    <a
      href={`#${REVIEWS_ANCHOR}`}
      className={className ? `hrb ${className}` : 'hrb'}
      aria-label={ratingLabel(average)}
      onClick={onClick}
      data-testid="hero-rating"
    >
      <span className="hrb-stars" aria-hidden="true">
        <Stars rating={average} size={14} />
      </span>
      <span className="hrb-avg" aria-hidden="true">{average.toFixed(1)}</span>
      <svg className="hrb-go" aria-hidden="true" viewBox="0 0 16 16" width="12" height="12">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}
