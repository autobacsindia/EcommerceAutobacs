/**
 * Home banner sizes. Everything (card, words, button) comes from the card's
 * width, so the banner keeps the same proportions on every phone and the words
 * always clear the button and the dots. Pure, tested.
 */
export const HERO_GUTTER = 16;
/** Tablets and unfolded phones: a centred banner, not a stretched one. */
export const HERO_MAX_W = 620;
/** Room kept free at the bottom for the dots. */
export const HERO_DOTS_H = 24;

export interface HeroLayout {
  w: number;
  h: number;
  title: number; titleLine: number;
  sub: number; subLine: number; subGap: number;
  cta: number; ctaText: number; ctaGap: number;
  pad: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function heroLayout(windowWidth: number): HeroLayout {
  const w = Math.round(clamp(windowWidth - HERO_GUTTER * 2, 240, HERO_MAX_W));
  const h = Math.round(clamp(w * 0.54, 168, 300));
  const k = clamp(w / 361, 0.82, 1.4);
  const r = (n: number) => Math.round(n * k * 2) / 2;
  return {
    w, h,
    title: r(24), titleLine: r(28),
    sub: r(12.5), subLine: r(16.5), subGap: r(5),
    cta: r(34), ctaText: r(13), ctaGap: r(10),
    pad: r(18),
  };
}

/** Height of the words with both texts on two lines (`textScale`: the most text can grow). */
export function heroCopyHeight(l: HeroLayout, textScale = 1): number {
  return (l.titleLine * 2 + l.subLine * 2) * textScale + l.subGap + l.ctaGap + l.cta;
}
