'use client';

/**
 * "Customer reviews" — every review an admin flagged as a testimonial, styled
 * the way shoppers already know from review sites: a summary header with the
 * site-wide score, then cards with a coloured initial, the name, "2 weeks ago",
 * the stars and the words.
 *
 * ── Honest labelling ────────────────────────────────────────────────────────
 * These are reviews written on autobacsindia.com (or entered by staff into our
 * own review system). They are NOT pulled from Google, so the section never
 * says "Google reviews" and never shows Google's logo. The only Google link is
 * the optional "Review us on Google" button, which appears only once the real
 * Business Profile link is set (GOOGLE_REVIEW_URL on the backend, Railway).
 *
 * ── Why it slides ───────────────────────────────────────────────────────────
 * The track is a plain scroll-snap container, not a transform carousel: that is
 * what makes it swipeable on a phone, draggable with a trackpad and reachable
 * by keyboard for free, and it degrades to a scrollable row if the JavaScript
 * never runs. Auto-advance and the arrows are then just `scrollTo`.
 *
 * ── Why it pauses ───────────────────────────────────────────────────────────
 * Movement that cannot be stopped is a genuine accessibility failure (WCAG
 * 2.2.2): it slides away mid-sentence. So it stops on hover, on keyboard focus,
 * while a finger is down, when the tab is hidden, once someone has used the
 * arrows, and permanently for a visitor who has asked for reduced motion.
 *
 * ── Why it is compact ───────────────────────────────────────────────────────
 * The first version had 300px cards under a big header, and the owner found it
 * took too much of the page. It is now one strip: the score on the left and
 * short cards (three lines of text) on the right, under half the height.
 *
 * ── Why the text is clipped ─────────────────────────────────────────────────
 * One 150-word review made its card four times the height of the others and
 * pushed the whole section down the page. Cards are a fixed height with the
 * quote clamped (so nothing shifts as slides move), and the full text opens in
 * a dialog.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Stars } from './ProductTile';
import type { StoreReview, StoreReviewSummary } from './storeData';
import { avatarColour, formatCount, initial, relativeTime } from './reviewFormat';
import { REVIEWS_ANCHOR } from './HeroRatingBadge';

/** Long enough to read a short review before it moves. */
const ADVANCE_MS = 5000;

export default function ReviewStrip({
  reviews,
  summary = null,
  now,
  googleReviewUrl = null,
}: {
  reviews: StoreReview[];
  /** Site-wide score; the header shows no number without it. */
  summary?: StoreReviewSummary | null;
  /** Server render time, for "2 weeks ago" — see relativeTime() for why it is a prop. */
  now: number;
  /** Our Google Business Profile review link, if the owner has given us one. */
  googleReviewUrl?: string | null;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  // Once a visitor steers with the arrows, the strip stops moving on its own:
  // otherwise it jumps away from the card they just chose.
  const [steered, setSteered] = useState(false);
  const [edge, setEdge] = useState({ start: true, end: false });
  const [open, setOpen] = useState<StoreReview | null>(null);
  // Which quotes are actually cut off. Measured rather than guessed from the
  // character count, because the cut depends on the rendered width.
  const [clipped, setClipped] = useState<Record<number, boolean>>({});

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const next: Record<number, boolean> = {};
    track.querySelectorAll<HTMLElement>('[data-quote]').forEach((el) => {
      const i = Number(el.dataset.quote);
      next[i] = el.scrollHeight - el.clientHeight > 2;
    });
    setClipped(next);
  }, []);

  const updateEdges = useCallback(() => {
    const t = trackRef.current;
    if (!t) return;
    setEdge({ start: t.scrollLeft <= 4, end: t.scrollLeft + t.clientWidth >= t.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    measure();
    updateEdges();
    const onResize = () => { measure(); updateEdges(); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [measure, updateEdges, reviews]);

  /** One card plus the gap, read from the DOM so the step is right at every breakpoint. */
  const step = useCallback(() => {
    const track = trackRef.current;
    const card = track?.querySelector<HTMLElement>('[data-card]');
    if (!track || !card) return 0;
    return card.offsetWidth + parseFloat(getComputedStyle(track).columnGap || '0');
  }, []);

  useEffect(() => {
    if (reviews.length < 2 || steered) return;
    const track = trackRef.current;
    if (!track) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const tick = () => {
      if (paused || document.hidden) return;
      const end = track.scrollWidth - track.clientWidth;
      // A 2px tolerance: fractional widths mean the last position is rarely
      // exactly `end`, and without it the track would never wrap around.
      const atEnd = track.scrollLeft >= end - 2;
      track.scrollTo({ left: atEnd ? 0 : track.scrollLeft + step(), behavior: 'smooth' });
    };

    const id = setInterval(tick, ADVANCE_MS);
    return () => clearInterval(id);
  }, [paused, steered, reviews.length, step]);

  // Escape closes the full-review dialog.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (!reviews.length) return null;

  const hold = () => setPaused(true);
  const release = () => setPaused(false);
  const page = (dir: 1 | -1) => {
    setSteered(true);
    trackRef.current?.scrollBy({ left: dir * step(), behavior: 'smooth' });
  };

  return (
    // id="reviews" is the target of the hero's rating badge (HeroRatingBadge);
    // tabIndex -1 lets that link move keyboard focus here after scrolling.
    <section id={REVIEWS_ANCHOR} tabIndex={-1} className="st-card sh-rv" aria-labelledby="sh-reviews">
      {/* The summary panel: the score, the count and the way to add one. On a
          desktop it sits to the left of the cards; on a phone it folds into
          two short lines above them. */}
      <div className="sh-rv-sum">
        <h2 id="sh-reviews" className="sh-rv-h2">Customer reviews</h2>
        {summary ? (
          <div className="sh-rv-score">
            <span className="sh-rv-avg">{summary.average.toFixed(1)}</span>
            <span className="sh-rv-score-side">
              <Stars rating={summary.average} size={16} />
              <span className="sh-rv-count">Based on {formatCount(summary.count)} reviews</span>
            </span>
          </div>
        ) : (
          <p className="sh-rv-count">What our customers say about their upgrades</p>
        )}
        <div className="sh-rv-actions">
          <Link href="/orders" className="sh-rv-cta">Write a review</Link>
          {googleReviewUrl && (
            <a href={googleReviewUrl} target="_blank" rel="noopener noreferrer" className="sh-rv-cta sh-rv-cta-alt">
              Review us on Google
            </a>
          )}
          {reviews.length > 1 && (
            <span className="sh-rv-arrows">
              <button type="button" className="sh-rv-arrow" aria-label="Previous reviews" onClick={() => page(-1)} disabled={edge.start}>‹</button>
              <button type="button" className="sh-rv-arrow" aria-label="More reviews" onClick={() => page(1)} disabled={edge.end}>›</button>
            </span>
          )}
        </div>
      </div>

      <div
        ref={trackRef}
        className="sh-reviews"
        onScroll={updateEdges}
        onMouseEnter={hold}
        onMouseLeave={release}
        onFocusCapture={hold}
        onBlurCapture={release}
        onTouchStart={hold}
        onTouchEnd={release}
        // A labelled group, so a screen reader announces what the moving region
        // is; `aria-live=off` because the slides are not news, they are content.
        role="group"
        aria-label={`${reviews.length} customer reviews`}
        aria-live="off"
      >
        {reviews.map((r, k) => {
          const when = relativeTime(r.date, now);
          return (
            <article className="sh-review" key={k} data-card>
              <div className="sh-review-top">
                <ReviewerLine review={r} when={when} />
                <Stars rating={r.rating} size={13} />
              </div>
              <blockquote className="sh-review-quote" data-quote={k}>{r.quote}</blockquote>
              <div className="sh-review-foot">
                {r.product ? (
                  <Link href={r.product.href} className="sh-review-product">{r.product.name}</Link>
                ) : <span />}
                {clipped[k] && (
                  <button type="button" className="sh-review-more" onClick={() => setOpen(r)}>
                    Read more
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {open && (
        <div className="sh-rev-backdrop" role="dialog" aria-modal="true" aria-label={`Review by ${open.name}`}>
          {/* Click-outside-to-close. Named differently from the visible Close
              button below so a screen reader does not read out two identical
              controls in the same dialog. */}
          <button type="button" className="sh-rev-dismiss" aria-label="Close the review" onClick={() => setOpen(null)} />
          <div className="sh-rev-modal">
            <ReviewerLine review={open} when={relativeTime(open.date, now)} />
            <Stars rating={open.rating} size={17} />
            <p className="sh-rev-full">{open.quote}</p>
            {open.product && (
              <Link href={open.product.href} className="sh-review-product">
                <span className="sh-review-on">Bought:</span> {open.product.name}
              </Link>
            )}
            <button type="button" className="sh-btn sh-btn-outline sh-rev-close" onClick={() => setOpen(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function ReviewerLine({ review, when }: { review: StoreReview; when: string | null }) {
  return (
    <div className="sh-review-who">
      <span className="sh-review-avatar" aria-hidden="true" style={{ background: avatarColour(review.name) }}>
        {initial(review.name)}
      </span>
      <span className="sh-review-meta">
        <span className="sh-review-name">{review.name}</span>
        <span className="sh-review-sub">
          {when && review.date && <time className="sh-review-date" dateTime={review.date}>{when}</time>}
          {review.verified && <span className="sh-review-verified">Verified purchase</span>}
        </span>
      </span>
    </div>
  );
}
