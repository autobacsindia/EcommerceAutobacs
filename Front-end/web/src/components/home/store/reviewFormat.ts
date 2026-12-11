/**
 * Small pure helpers for the home-page review cards, kept out of the component
 * so they can be tested without rendering anything.
 */

const DAY = 24 * 60 * 60 * 1000;

/**
 * "2 weeks ago", the way review sites write it.
 *
 * `now` is passed in, never read here: the page is rendered on the server (and
 * cached), then hydrated in the browser. If each side read its own clock, a
 * review written "6 days ago" on the server could be "a week ago" in the
 * browser and React would report a hydration mismatch. The server's render
 * time travels down as a prop, so both sides print the same words.
 */
export function relativeTime(iso: string | undefined, now: number): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  // A date in the future (clock skew, a bad import) reads as "today", not "in 3 days".
  const days = Math.max(0, Math.floor((now - then) / DAY));
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) {
    const w = Math.floor(days / 7);
    return w === 1 ? 'a week ago' : `${w} weeks ago`;
  }
  if (days < 365) {
    const m = Math.floor(days / 30);
    return m === 1 ? 'a month ago' : `${m} months ago`;
  }
  const y = Math.floor(days / 365);
  return y === 1 ? 'a year ago' : `${y} years ago`;
}

/**
 * Avatar circle colours. Every one holds white initials at 4.5:1 or better, so
 * the letter stays readable whichever colour a name lands on.
 */
export const AVATAR_COLOURS = ['#0a5c33', '#1558b0', '#6a1b9a', '#b3261e', '#00695c', '#ad1457', '#455a64', '#8a4b08'] as const;

/** The same name always gets the same colour, so a reviewer looks the same everywhere. */
export function avatarColour(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLOURS[h % AVATAR_COLOURS.length];
}

/** "KP VAJRAMUNIE" → "K"; an empty name → "?". */
export function initial(name: string): string {
  return (name.trim()[0] || '?').toUpperCase();
}

/** 1234 → "1,234" in the Indian grouping the rest of the store uses. */
export function formatCount(n: number): string {
  return n.toLocaleString('en-IN');
}
