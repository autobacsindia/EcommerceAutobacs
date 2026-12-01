import Image from 'next/image';

/**
 * Christmas Drive artwork for the sale-event hero (festival style 'christmas').
 *
 * CSS snow + two small optimised WebPs (store.css, "CHRISTMAS"); fixed boxes so
 * nothing shifts (CLS).
 * Every piece is decorative — aria-hidden and pointer-events: none — so it can
 * never sit on top of a button. All motion is CSS transform/opacity and is
 * declared only under prefers-reduced-motion: no-preference.
 */

/** The night stage behind the hero: two layers of falling snow and a soft snowdrift. */
export function ChristmasStage() {
  return (
    <div className="xmh-stage" aria-hidden="true">
      <span className="xmh-snow xmh-snow-far" />
      <span className="xmh-snow xmh-snow-near" />
      <span className="xmh-drift" />
    </div>
  );
}

/**
 * The centrepiece (owner's reference, 2026-12-01): Santa driving a red Toyota Hilux
 * — reindeer riding along, wreath on the grille, gifts in the bed. One optimised
 * WebP (public/images/christmas/hilux-santa.webp, cut from the owner's artwork; the
 * area behind the deal cards is transparent so the REAL cards sit on the hero sky).
 *
 * Its box has a fixed aspect ratio in CSS, so the image arriving moves nothing
 * (CLS). Light, cheap motion on top: the roof light bar twinkles, snow kicks up
 * from the front wheel, and Santa's "Ho ho ho!" bubble pops in once — all CSS,
 * all off under reduced motion. Decorative: aria-hidden, never takes a tap.
 */
export const HILUX_W = 985;
export const HILUX_H = 392;

export function ChristmasHilux() {
  return (
    <div className="xmh-hilux" aria-hidden="true">
      <div className="xmh-hilux-pic">
      <Image
        src="/images/christmas/hilux-santa.webp"
        alt=""
        width={HILUX_W}
        height={HILUX_H}
        priority
        // One pre-sized 86 kB WebP in /public: the site's loader only resizes R2 and
        // Cloudinary images, so a srcset would list the same file six times.
        unoptimized
        className="xmh-hilux-img"
      />
      {/* Roof light bar: five lamps, twinkling in turn. Positions are % of the picture. */}
      {[[29.8, 7.2], [32.6, 5.6], [35.5, 5.1], [38.9, 4.3], [42.3, 3.8]].map(([x, y], i) => (
        <span key={i} className="xmh-lamp" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * -0.32}s` }} />
      ))}
      <span className="xmh-headlight" style={{ left: '28.8%', top: '44%' }} />
      <span className="xmh-kick">
        {Array.from({ length: 7 }, (_, i) => <i key={i} style={{ animationDelay: `${i * 0.22}s` }} />)}
      </span>
      </div>
      <span className="xmh-hilux-bubble">Ho ho ho! <b>Christmas deals</b> ↓</span>
    </div>
  );
}

/** The glowing lantern with gifts, bottom-left of the hero (desktop). */
export function ChristmasLantern() {
  return (
    <span className="xmh-lantern" aria-hidden="true">
      <Image src="/images/christmas/lantern-gifts.webp" alt="" width={180} height={190} unoptimized className="xmh-lantern-img" />
      <span className="xmh-lantern-glow" />
    </span>
  );
}
