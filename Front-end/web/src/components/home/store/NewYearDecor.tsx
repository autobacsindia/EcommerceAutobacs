/**
 * New Year hero picture (festival style 'newyear', owner's green design, 2026-12-31).
 *
 * Our green pickup carrying gifts, on a snowy road under fireworks. Rendered for this
 * site from the licensed 3D model in public/models/toyota-hilux (CC BY 4.0: the credit
 * link MUST stay visible, see CREDITS.txt there); everything around it is our own work.
 *
 * - The largest picture on the page (LCP): AVIF with a WebP fallback, two widths, and a
 *   separate phone composition. Fixed aspect ratios in CSS, so nothing shifts (CLS).
 * - The left 40% is calm brand green: the headline and buttons are real HTML on top.
 */
const DIR = '/images/newyear';
const set = (name: string, widths: number[], ext: string) => widths.map((w) => `${DIR}/${name}-${w}.${ext} ${w}w`).join(', ');
const WIDE = [1440, 2400];
const PHONE = [750, 1080];

export function NewYearScene() {
  return (
    <>
      <picture className="nyh-scene" aria-hidden="true">
        <source media="(max-width: 1100px)" type="image/avif" srcSet={set('drive-mobile', PHONE, 'avif')} sizes="(max-width: 768px) 100vw, 64vw" />
        <source media="(max-width: 1100px)" type="image/webp" srcSet={set('drive-mobile', PHONE, 'webp')} sizes="(max-width: 768px) 100vw, 64vw" />
        <source type="image/avif" srcSet={set('drive', WIDE, 'avif')} sizes="100vw" />
        <img
          className="nyh-img"
          src={`${DIR}/drive-1440.webp`}
          srcSet={set('drive', WIDE, 'webp')}
          sizes="100vw"
          width={2400}
          height={760}
          alt=""
          fetchPriority="high"
          decoding="async"
          draggable={false}
        />
      </picture>
      <p className="nyh-credit">
        Truck model: <a href="https://sketchfab.com/3d-models/2022-toyota-hilux-82bd37c5065040098fb0b86e07fcb959" target="_blank" rel="noopener noreferrer nofollow">BHP3D</a>
        {', '}<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer nofollow">CC BY 4.0</a>
      </p>
    </>
  );
}

/** The gold bow on the "Up to N% off" tag. */
export function GoldBow({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a 16 KB decoration with fixed dimensions
  return <img src={`${DIR}/bow.webp`} width={300} height={337} alt="" aria-hidden="true" className={className} draggable={false} />;
}

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export function HourglassIcon({ className }: { className?: string }) {
  return (
    <svg {...svg} className={className}>
      <path d="M5 2.5h14M5 21.5h14M7 2.5v4.2c0 2 5 4 5 5.3s-5 3.3-5 5.3v4.2M17 2.5v4.2c0 2-5 4-5 5.3s5 3.3 5 5.3v4.2" />
      <path d="M9 7.2h6l-3 2.7zM8.7 20.6c0-2.3 3.3-2.2 3.3-4 0 1.8 3.3 1.7 3.3 4z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ArrowIcon({ className }: { className?: string }) {
  return <svg {...svg} strokeWidth={2.2} width={18} height={18} className={className}><path d="M4 12h15M13 6l6 6-6 6" /></svg>;
}
