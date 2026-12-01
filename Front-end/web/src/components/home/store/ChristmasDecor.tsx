/**
 * Christmas Drive scene for the sale-event hero (festival style 'christmas').
 *
 * One full-bleed background supplied by the owner (379.webp, 2026-12-01): snowy
 * pines with lights, the lantern with gifts, Santa's red Toyota Hilux with the
 * reindeer, the cabin, a blank lit wooden sign and garlands in the top corners (top 50px of
 * sky trimmed so the truck sits where the reference has it).
 * "HILUX" was retouched off the door (owner's request); the grille badge stays.
 * The headline, counts, buttons, countdown, deal cards and the sign's
 * "Christmas Specials" are live HTML on top of it.
 *
 * - AVIF with WebP fallback, two widths for desktop and a separate crop for phones
 *   (truck, tree and sign). Pre-sized files in /public: the site's image loader only
 *   resizes R2/Cloudinary images, so this is a plain <picture>.
 * - The box has a fixed aspect ratio in CSS, so nothing shifts when it loads (CLS);
 *   fetchPriority high because it is the home page's largest picture (LCP).
 * - Light motion on top, CSS only and off under reduced motion: falling snow,
 *   twinkling roof-bar and tree lights, the lantern flickering.
 * - Decorative throughout: aria-hidden, pointer-events none.
 */
import TruckArrivalLoader from '@/components/festival/christmas/TruckArrivalLoader';

export const SCENE_W = 1774;
export const SCENE_H = 630;

/** Light points as % of the desktop picture: [left %, top %, size %]. */
const TWINKLES: [number, number, number][] = [
  // roof light bar
  [54.7, 21.4, 2.4], [56.8, 21.0, 2.4], [59.0, 20.3, 2.4], [61.2, 19.7, 2.4], [63.5, 19.0, 2.4],
  // the lit tree behind the truck, and its star
  [41.4, 14.2, 2.2], [41.7, 28.5, 1.1], [40.6, 38.0, 1.1], [42.8, 34.9, 1.1], [39.5, 31.8, 1.0], [43.6, 42.3, 1.0],
  // the small tree in the bed, the cabin windows
  [77.3, 17.4, 1.4], [84.6, 38.9, 1.6],
  // the pines on the left
  [3.4, 39.6, 1.0], [6.2, 47.7, 1.0], [4.5, 58.8, 1.0], [8.0, 35.2, 0.9],
];

export function ChristmasScene() {
  return (
    <div className="xmh-scene" aria-hidden="true">
      <div className="xmh-pic">
        <picture>
          <source media="(max-width: 1100px)" type="image/avif" srcSet="/images/christmas/hero-mobile.avif" />
          <source media="(max-width: 1100px)" type="image/webp" srcSet="/images/christmas/hero-mobile.webp" />
          <source type="image/avif" srcSet="/images/christmas/hero-1200.avif 1200w, /images/christmas/hero-1774.avif 1774w" sizes="100vw" />
          <img
            className="xmh-scene-img"
            src="/images/christmas/hero-1774.webp"
            srcSet="/images/christmas/hero-1200.webp 1200w, /images/christmas/hero-1774.webp 1774w"
            sizes="100vw"
            width={SCENE_W}
            height={SCENE_H}
            alt=""
            fetchPriority="high"
            decoding="async"
          />
        </picture>
        {/* Once per visit: the truck sweeps in, brakes, flashes its lights (lazy, Christmas only). */}
        <TruckArrivalLoader />
        <span className="xmh-fx">
          {TWINKLES.map(([x, y, s], i) => (
            <span key={i} className="xmh-twinkle" style={{ left: `${x}%`, top: `${y}%`, width: `${s}%`, animationDelay: `${(i * -0.37).toFixed(2)}s` }} />
          ))}
          <span className="xmh-flicker" />
        </span>
        {/* The owner's blank lit sign, lettered live. */}
        <span className="xmh-sign">
          <span>Christmas</span>
          <span>Specials</span>
        </span>
      </div>
      <span className="xmh-snow xmh-snow-far" />
      <span className="xmh-snow xmh-snow-near" />
    </div>
  );
}
