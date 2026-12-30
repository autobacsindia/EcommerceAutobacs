/**
 * Colour values for light and dark. Pure (no React Native), so `npm test` can
 * check every token in both schemes. Screens import `colors` from ./theme,
 * which picks one set for this run of the app.
 *
 * THE RULE (unchanged from the light design): every colour comes from the
 * Autobacs logo or the website's store.css. Dark mode adds no new hue: it uses
 * the carbon/void neutrals already in the logo, white at lower opacity for text
 * and lines (`alpha`), and lighter tints of the brand colours (`mix`) where a
 * brand colour must read on a dark surface.
 */

// ── palette ──────────────────────────────────────────────────────────────────

/** The raw brand palette. Prefer the semantic names in `colors` in screens. */
export const palette = {
  // Autobacs green (logo "B", primary actions)
  green: '#0a5c33',
  greenDeep: '#084a29',
  greenMid: '#0b6b3c',
  /** Green that still reads on carbon / black backgrounds. */
  greenOnDark: '#228a57',
  greenSoft: '#e7f3ec',
  greenFaint: '#f2f8f4',
  /** Website hero "mint" slide (store.css `.sh-slide-mint`). */
  greenMint: '#d9efe2',

  // Ink & carbon (wordmark, header, launch)
  ink: '#0f1111',
  carbon: '#121414',
  carbon2: '#1d2121',
  void: '#080808',

  // Neutrals
  white: '#ffffff',
  page: '#f6f7f6',
  /** Website page grey (store.css --bg); WhatsApp-style search pill fill. */
  mist: '#eef1f0',
  line: '#dfe3e2',
  steel: '#707070',
  muted: '#5f6363',
  ink2: '#333838',
  chrome: '#c4c4c4',

  // Accents (used sparingly)
  /**
   * Lime highlight from the owner's premium home mockup (2026-12-11): the
   * "55% Off" words and the hero button on dark green. Only ever on the green
   * hero surfaces, with `greenDeep` text on it.
   */
  lime: '#8ee03b',
  gold: '#f2a516',
  red: '#cc0c39',

  black: '#000000',
} as const;

/**
 * A brand colour at some opacity — the ONLY sanctioned way to get a scrim,
 * glass fill or soft tint. `alpha(palette.ink, 0.5)` → `rgba(15,17,17,0.5)`.
 */
export function alpha(hex: string, opacity: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  const a = Math.max(0, Math.min(1, opacity));
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}


/** A brand colour blended toward another (tints/shades keep the hue). `mix(red, white, 0.3)`. */
export function mix(hex: string, toward: string, amount: number): string {
  const rgb = (h: string) => {
    const s = h.replace('#', '');
    const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.slice(0, 6);
    const n = parseInt(f, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = rgb(hex);
  const b = rgb(toward);
  const t = Math.max(0, Math.min(1, amount));
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/**
 * Semantic colours. The older names (`bg`, `card`, `header`, `greenDark`…) are
 * kept so every existing screen still compiles and simply picks up the new
 * values.
 */
const light = {
  /** Brand green — key actions, prices in context, active states. */
  green: palette.green,
  greenDark: palette.greenDeep,
  /** Prices on cards: deep green on white, plain light text in dark mode where green is too dim to read. */
  price: palette.greenDeep,
  greenDeep: palette.greenDeep,
  greenMid: palette.greenMid,
  greenOnDark: palette.greenOnDark,
  greenSoft: palette.greenSoft,
  greenFaint: palette.greenFaint,

  /** Text. */
  ink: palette.ink,
  ink2: palette.ink2,
  muted: palette.muted,
  grey: palette.steel,
  steel: palette.steel,
  chrome: palette.chrome,

  /** Surfaces. */
  bg: palette.page,
  page: palette.page,
  card: palette.white,
  /** Inset fills: search fields, image wells. */
  subtle: palette.page,
  /** Hairline for cards and dividers (draw at StyleSheet.hairlineWidth or 1). */
  line: palette.line,
  /** Border for inputs / outline controls that must read as tappable. */
  lineStrong: palette.chrome,

  /** Dark chrome: header, tab bar, reels UI, launch. */
  header: palette.carbon,
  header2: palette.carbon2,
  carbon: palette.carbon,
  carbon2: palette.carbon2,
  void: palette.void,

  /** Status / accents. */
  red: palette.red,
  redSoft: alpha(palette.red, 0.08),
  star: palette.gold,
  gold: palette.gold,
  goldSoft: alpha(palette.gold, 0.14),
  success: palette.greenMid,

  white: palette.white,
  black: palette.black,
  /** Dark text on a fixed light accent (gold badge) — the same in both schemes. */
  onAccent: palette.ink,
  /** Toasts and the offline banner: a dark pill with white text, lifted off the page in dark. */
  inverseSurface: palette.ink,
  /** Text on an `ink` fill (the black "primary" button): white in light, ink in dark where the fill turns light. */
  onInk: palette.white,

  /** Overlays — always derived from ink/white, never a new hue. */
  scrim: alpha(palette.ink, 0.45),
  scrimStrong: alpha(palette.ink, 0.72),
  glassLight: alpha(palette.white, 0.72),
  glassDark: alpha(palette.carbon, 0.62),
  onDarkMuted: alpha(palette.white, 0.72),
  onDarkFaint: alpha(palette.white, 0.18),
  pressedOnDark: alpha(palette.white, 0.22),
  pressedOnLight: alpha(palette.green, 0.12),
  skeleton: palette.line,
  skeletonSheen: alpha(palette.white, 0.65),

  /**
   * WhatsApp-style surfaces (owner, 2026-11-22): white screens, a grey rounded
   * search pill, green-tint selected chips / active tab (= `greenSoft`).
   */
  screen: palette.white,
  searchFill: palette.mist,
  /** Product photo well — the website's `.st-tile-media` grey. */
  well: palette.page,
  /** WhatsApp Status-style segmented ring around reel avatars. */
  storyRing: palette.green,
};

export type ColorTokens = { [K in keyof typeof light]: string };

/**
 * Dark scheme. Same token names, so every screen that uses tokens goes dark.
 * `white` stays white (text and icons on green/carbon); surfaces use `card`,
 * `screen`, `bg`; body text uses `ink`; text on a fixed light accent (gold
 * badges) uses `onAccent`.
 */
const dark: ColorTokens = {
  ...light,
  green: palette.greenOnDark,
  greenDark: palette.green,
  price: palette.mist,
  greenDeep: palette.green,
  greenMid: palette.greenOnDark,
  greenSoft: alpha(palette.greenOnDark, 0.22),
  greenFaint: alpha(palette.greenOnDark, 0.12),

  ink: palette.mist,
  ink2: palette.line,
  muted: alpha(palette.white, 0.66),
  grey: alpha(palette.white, 0.56),
  steel: alpha(palette.white, 0.56),
  chrome: alpha(palette.white, 0.34),

  bg: palette.void,
  page: palette.void,
  card: palette.carbon,
  subtle: palette.carbon2,
  line: alpha(palette.white, 0.1),
  lineStrong: alpha(palette.white, 0.26),

  red: mix(palette.red, palette.white, 0.35),
  redSoft: alpha(palette.red, 0.2),
  goldSoft: alpha(palette.gold, 0.2),
  success: palette.greenOnDark,

  glassLight: alpha(palette.carbon, 0.8),
  inverseSurface: palette.carbon2,
  onInk: palette.ink,
  pressedOnLight: alpha(palette.white, 0.08),
  skeleton: palette.carbon2,
  skeletonSheen: alpha(palette.white, 0.08),

  screen: palette.carbon,
  searchFill: palette.carbon2,
  well: palette.carbon2,
  storyRing: palette.greenOnDark,
};

export type Scheme = 'light' | 'dark';

export function buildColors(scheme: Scheme): ColorTokens {
  return scheme === 'dark' ? dark : light;
}

/**
 * Website hero slide tones (store.css `.sh-slide-green` / `-mint`); the third
 * website tone (sand) is off-palette, so the app uses a white/page wash. In
 * dark, mint and light become dark washes so a slide never glares.
 */
export function buildSlideTones(_scheme: Scheme) {
  // Premium look (owner's mockup, 2026-12-11): every slide is a deep green wash
  // with white words in both schemes, each a slightly different shade of the
  // brand green so the carousel still reads as separate slides.
  const ink = palette.white;
  const muted = alpha(palette.white, 0.82);
  return {
    green: { from: palette.greenMid, to: mix(palette.green, palette.void, 0.55), ink, muted },
    mint: { from: mix(palette.greenDeep, palette.void, 0.15), to: mix(palette.green, palette.void, 0.72), ink, muted },
    light: { from: palette.carbon2, to: mix(palette.green, palette.void, 0.6), ink, muted },
  };
}

/**
 * The green "forest" band behind the home header and the tab titles: deep at
 * the top, brand green in the middle. Same in both schemes (the band is the
 * brand, not a surface).
 */
export const forest = {
  top: mix(palette.green, palette.void, 0.62),
  mid: mix(palette.green, palette.void, 0.3),
  low: palette.green,
  ridge: alpha(palette.void, 0.36),
  ridgeFar: alpha(palette.void, 0.2),
  pine: alpha(palette.void, 0.45),
  mist: alpha(palette.white, 0.08),
} as const;
export type SlideTone = 'green' | 'mint' | 'light';
