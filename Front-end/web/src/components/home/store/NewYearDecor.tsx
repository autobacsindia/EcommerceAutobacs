/**
 * New Year scene for the sale-event hero (festival style 'newyear', 2026-12-31).
 *
 * A night highway as a long-exposure photograph: headlights on the left, tail lights
 * on the right, and one trail that leaves the road and writes "2027" over the city.
 * Our own artwork (drawn for this site, no stock or licensed picture).
 *
 * - Two layers. The road is the largest picture (LCP): AVIF with a WebP fallback, two
 *   desktop widths and a separate phone composition. "2027" is light on black, laid
 *   over it with `screen`, so it can be drawn left to right once as the page opens.
 * - Fixed aspect ratios in CSS, so nothing shifts as they load (CLS).
 * - Decorative: aria-hidden, no pointer events. Reduced motion shows it finished.
 */
export const NY_SCENE_W = 1920;
export const NY_SCENE_H = 682;
const DIR = '/images/newyear';

function Layer({ name, className, priority = false }: { name: 'hero' | 'year'; className: string; priority?: boolean }) {
  const wide = (ext: string) => `${DIR}/${name}-1200.${ext} 1200w, ${DIR}/${name}-1920.${ext} 1920w`;
  return (
    <picture>
      <source media="(max-width: 1100px)" type="image/avif" srcSet={`${DIR}/${name}-mobile.avif`} />
      <source media="(max-width: 1100px)" type="image/webp" srcSet={`${DIR}/${name}-mobile.webp`} />
      <source type="image/avif" srcSet={wide('avif')} sizes="100vw" />
      <img
        className={className}
        src={`${DIR}/${name}-1920.webp`}
        srcSet={wide('webp')}
        sizes="100vw"
        width={NY_SCENE_W}
        height={NY_SCENE_H}
        alt=""
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
      />
    </picture>
  );
}

export function NewYearScene() {
  return (
    <div className="nyh-scene" aria-hidden="true">
      <Layer name="hero" className="nyh-img" priority />
      <Layer name="year" className="nyh-img nyh-year" />
    </div>
  );
}
