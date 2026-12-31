/**
 * New Year hero artwork (festival style 'newyear'), taken from the owner's own design
 * picture (2027-01-01). The buttons, the discount figure and the countdown were retouched
 * out of it, because those are live HTML laid on top:
 *
 * - `hero-*`: the whole scene, with an EMPTY red tag (desktop and tablet).
 * - `title-m-*`, `truck-m-*`, `tag`: the same scene in three pieces for phones.
 * - The lettering ("Happy New Year 2027 / Start the year with a better drive") is part of
 *   the picture, so NewYearHero repeats it as text for screen readers and search.
 *
 * Largest picture on the page (LCP): AVIF with a WebP fallback, several widths, and fixed
 * aspect ratios in CSS so nothing shifts (CLS). Each screen size downloads only its own.
 */
const DIR = '/images/newyear';
const NONE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const set = (name: string, widths: number[], ext: string) => widths.map((w) => `${DIR}/${name}-${w}.${ext} ${w}w`).join(', ');
const WIDE = [1280, 1661, 2400];
const PHONE = [750, 1125];
const PHONE_MEDIA = '(max-width: 768px)';

/** The full scene; on phones, just its lettering. */
export function NewYearScene() {
  return (
    <picture className="nyh-scene" aria-hidden="true">
      <source media={PHONE_MEDIA} type="image/avif" srcSet={set('title-m', PHONE, 'avif')} sizes="100vw" />
      <source media={PHONE_MEDIA} type="image/webp" srcSet={set('title-m', PHONE, 'webp')} sizes="100vw" />
      <source type="image/avif" srcSet={set('hero', WIDE, 'avif')} sizes="100vw" />
      <img
        className="nyh-img"
        src={`${DIR}/hero-1661.webp`}
        srcSet={set('hero', WIDE, 'webp')}
        sizes="100vw"
        width={1661}
        height={593}
        alt=""
        fetchPriority="high"
        decoding="async"
        draggable={false}
      />
    </picture>
  );
}

/** Phones only: the pickup, under the buttons. Larger screens fetch nothing. */
export function NewYearTruck() {
  return (
    <picture className="nyh-truck" aria-hidden="true">
      <source media="(min-width: 769px)" srcSet={NONE} />
      <source type="image/avif" srcSet={set('truck-m', PHONE, 'avif')} sizes="100vw" />
      <img className="nyh-img" src={`${DIR}/truck-m-750.webp`} srcSet={set('truck-m', PHONE, 'webp')} sizes="100vw" width={750} height={566} alt="" decoding="async" draggable={false} />
    </picture>
  );
}

/** The gold gift beside the "Up to N% off" line. */
export function GoldGift({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a 3 KB decoration with fixed dimensions
  return <img src={`${DIR}/gift-gold.webp`} width={152} height={160} alt="" aria-hidden="true" className={className} loading="lazy" draggable={false} />;
}

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export function AlarmClockIcon({ className }: { className?: string }) {
  return (
    <svg {...svg} className={className}>
      <circle cx="12" cy="13" r="7.6" /><path d="M12 8.6V13h3.2M6.6 18.6 5 21M17.4 18.6 19 21M12 5.4V3.4M10.6 3.2h2.8" />
      <path d="M2.8 8.2a3.4 3.4 0 0 1 4.8-4.4zM21.2 8.2a3.4 3.4 0 0 0-4.8-4.4z" fill="currentColor" />
    </svg>
  );
}

export function ArrowIcon({ className }: { className?: string }) {
  return <svg {...svg} strokeWidth={2.2} width={18} height={18} className={className}><path d="M4 12h15M13 6l6 6-6 6" /></svg>;
}

/** What the shop sells, under the headline. Plain descriptions: no numbers, no promises. */
const FEATURES = [
  { a: 'Premium', b: 'Car Parts', icon: <><circle cx="12" cy="12" r="3.4" /><path d="M10.4 2.6h3.2l.5 2.6 1.9.8 2.2-1.5 2.3 2.3-1.5 2.2.8 1.9 2.6.5v3.2l-2.6.5-.8 1.9 1.5 2.2-2.3 2.3-2.2-1.5-1.9.8-.5 2.6h-3.2l-.5-2.6-1.9-.8-2.2 1.5-2.3-2.3L5 17l-.8-1.9-2.6-.5v-3.2l2.6-.5L5 9 3.5 6.800l2.3-2.300L8 6l1.9-.8z" transform="translate(1.2 1.2) scale(.9)" /></> },
  { a: 'Performance', b: 'Upgrades', icon: <><path d="M3 17v-4.600l1.8-1.600L7 6.200h10l2.2 4.6 1.8 1.600V17zM4.8 10.800h14.400M9 14.600h6" /><path d="M4.6 17v2.400h2.800V17M16.6 17v2.400h2.800V17M5.6 13.600h1.400M17 13.600h1.4" /></> },
  { a: 'Top Brands', b: '& Accessories', icon: <path d="M6.5 4h11L22 9.5 12 21 2 9.500zM2 9.500h20M12 21 8 9.5 10 4M12 21l4-11.500L14 4" /> },
];

export function NewYearFeatures() {
  return (
    <ul className="nyh-features">
      {FEATURES.map((f) => (
        <li key={f.a}><svg {...svg} strokeWidth={1.3}>{f.icon}</svg><span>{f.a}<br />{f.b}</span></li>
      ))}
    </ul>
  );
}

/** Icons for the benefits strip, in the order of the theme's perks (GST, shipping, packing, handling, remote area). */
const PERK_ICONS = [
  <g key="gst"><circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" /><path d="m7.5 12.4 3 3 6-6.4" stroke="#fff" strokeWidth={2.4} /></g>,
  <g key="ship"><path d="M7 5.500h8.500v11H9.800M15.5 9h3.600l3 3.600v3.900h-1.700M2 8h5M1 11h5M2 14h4" /><circle cx="7.8" cy="17.5" r="2" /><circle cx="18.4" cy="17.5" r="2" /></g>,
  <path key="pack" d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7zM3.5 7l8.5 4.600L20.5 7M12 11.600v9.900M7.8 4.800l8.5 4.6" />,
  <path key="handle" d="M12 2.5 20 5.500v6c0 4.8-3.4 8.4-8 10-4.6-1.6-8-5.2-8-10v-6zM8.2 11.800l2.7 2.7 5-5.2" />,
  <path key="remote" d="M1.5 19 9 6l4 6.8 2.4-4L22.5 19zM6.6 10.300l2.4 1.9 2.2-1.9" />,
];
export const newYearPerkIcon = (i: number) => <svg {...svg} className="nyh-perk-ico">{PERK_ICONS[i % PERK_ICONS.length]}</svg>;

/** Laurel wreath beside "New Year benefits". */
export function LaurelIcon() {
  const leaf = [[4.8, 17.8, 40], [3, 14.2, 65], [2.7, 10.3, 92], [4, 6.7, 120], [6.8, 3.9, 145]];
  const side = leaf.map(([x, y, r]) => <ellipse key={r} cx={x} cy={y} rx="2.3" ry="1" transform={`rotate(${r} ${x} ${y})`} />);
  return (
    <svg viewBox="0 0 24 24" className="nyh-laurel" aria-hidden="true">
      <g fill="currentColor">{side}<g transform="matrix(-1 0 0 1 24 0)">{side}</g></g>
      <path d="M10.5 21C6.5 19 4.6 15.5 4.7 11.5 4.8 8.5 6 6 8 4.200M13.5 21c4-2 5.9-5.5 5.8-9.5-.1-3-1.3-5.5-3.3-7.3" fill="none" stroke="currentColor" />
    </svg>
  );
}
