/**
 * Small inline-SVG Christmas pieces shared by the header, the hero, the offer tiles
 * and the rest of the storefront while the Christmas theme is on (owner's reference,
 * 2026-12-01): pine garland, Santa hat, holly and tile icons.
 *
 * All decorative (aria-hidden, pointer-events none in CSS), no downloads, and the
 * shapes are computed once at module load from fixed numbers — the server and the
 * browser draw exactly the same markup (no hydration mismatch).
 */

type Pt = [number, number];

/** Needles along one branch: short strokes either side, angled back toward the base. */
function branchPath([x0, y0]: Pt, [x1, y1]: Pt, len: number, step = 3.2): string {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L = Math.hypot(dx, dy);
  const ux = dx / L;
  const uy = dy / L;
  let d = `M${x0} ${y0}L${x1} ${y1}`;
  for (let s = 4; s < L; s += step) {
    const px = x0 + ux * s;
    const py = y0 + uy * s;
    // Needles shorten toward the tip.
    const n = len * (0.55 + 0.45 * (1 - s / L));
    for (const side of [-1, 1]) {
      const a = Math.atan2(uy, ux) + side * 2.35;
      d += `M${px.toFixed(1)} ${py.toFixed(1)}l${(Math.cos(a) * n).toFixed(1)} ${(Math.sin(a) * n).toFixed(1)}`;
    }
  }
  return d;
}

const CORNER_BRANCHES: [Pt, Pt][] = [
  [[-6, -4], [150, 18]],
  [[-6, -4], [118, 52]],
  [[-6, 0], [70, 92]],
  [[-6, 4], [22, 118]],
  [[40, 4], [96, 30]],
  [[20, 20], [52, 70]],
];
const CORNER_DARK = CORNER_BRANCHES.map(([a, b]) => branchPath(a, b, 15)).join('');
const CORNER_LIGHT = CORNER_BRANCHES.map(([a, b]) => branchPath([a[0] + 2, a[1] + 2], [b[0] - 6, b[1] - 3], 10, 4.4)).join('');

/**
 * A pine bough with baubles hanging into a corner (top-left; `flip` mirrors it for
 * the top-right). viewBox 160 × 130.
 */
export function PineCorner({ className, flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 160 130" aria-hidden="true" focusable="false" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d={CORNER_DARK} stroke="#0d4a24" strokeWidth="2.1" strokeLinecap="round" fill="none" />
      <path d={CORNER_LIGHT} stroke="#2f8a4a" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      {/* Snow resting on the boughs. */}
      <path d="M8 2c20 2 50 6 84 10M10 8c22 8 52 22 70 30M4 14c14 14 30 36 40 56" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="7 9" opacity="0.85" fill="none" />
      <Bauble x={102} y={46} r={8} c="#d4142a" />
      <Bauble x={58} y={84} r={7} c="#f4c752" />
      <Bauble x={132} y={26} r={6} c="#f4c752" />
      <Bauble x={24} y={110} r={6.5} c="#d4142a" />
    </svg>
  );
}

function Bauble({ x, y, r, c }: { x: number; y: number; r: number; c: string }) {
  return (
    <g>
      <path d={`M${x} ${y - r - 7}v6`} stroke="#c99520" strokeWidth="1" />
      <rect x={x - 2} y={y - r - 2} width="4" height="3" rx="1" fill="#c99520" />
      <circle cx={x} cy={y} r={r} fill={c} />
      <circle cx={x - r * 0.35} cy={y - r * 0.35} r={r * 0.3} fill="#fff" opacity="0.6" />
    </g>
  );
}

/** A straight run of garland (for strip ends): viewBox 120 × 40. */
const RUN_BRANCHES: [Pt, Pt][] = [
  [[0, 20], [120, 16]],
  [[10, 22], [60, 36]],
  [[50, 18], [100, 4]],
  [[70, 20], [118, 34]],
];
const RUN_DARK = RUN_BRANCHES.map(([a, b]) => branchPath(a, b, 12)).join('');
export function PineRun({ className, flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 120 40" aria-hidden="true" focusable="false" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d={RUN_DARK} stroke="#145a2d" strokeWidth="1.9" strokeLinecap="round" fill="none" />
      <Bauble x={42} y={30} r={5} c="#d4142a" />
      <Bauble x={92} y={28} r={4.5} c="#f4c752" />
    </svg>
  );
}

/** Santa hat for the logo's corner: viewBox 60 × 44. */
export function SantaHat({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 60 44" aria-hidden="true" focusable="false">
      <path d="M8 34C10 16 22 4 38 4c8 0 14 6 17 15-5-4-10-3-12 2l-5 13z" fill="#d4142a" />
      <path d="M8 34C10 16 22 4 38 4c-10 4-18 14-20 30z" fill="#a50d1d" opacity="0.55" />
      <rect x="3" y="31" width="40" height="10" rx="5" fill="#fff" />
      <circle cx="54" cy="21" r="5.5" fill="#fff" />
    </svg>
  );
}

/** Holly sprig beside the headline: viewBox 64 × 48. */
export function HollySprig({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 48" aria-hidden="true" focusable="false">
      <path d="M30 26C22 8 6 10 2 16c6 0 6 6 12 6-4 4 0 8 4 6 0 6 6 6 12-2z" fill="#1f7a3c" />
      <path d="M34 26C42 6 58 8 62 14c-6 1-5 7-11 7 4 4 0 8-4 6 0 6-6 7-13-1z" fill="#2a9147" />
      <path d="M30 26C20 16 12 16 6 16M34 26c8-10 16-12 24-12" stroke="#0d4a24" strokeWidth="1.3" fill="none" />
      <circle cx="28" cy="32" r="5" fill="#d4142a" />
      <circle cx="37" cy="33" r="5" fill="#e0253f" />
      <circle cx="32" cy="40" r="5" fill="#b3121f" />
      <circle cx="26.5" cy="30.5" r="1.5" fill="#fff" opacity="0.7" />
      <circle cx="35.5" cy="31.5" r="1.5" fill="#fff" opacity="0.7" />
    </svg>
  );
}

/** Tile icons (white line art), 40 × 40. */
export function GiftIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect x="6" y="16" width="28" height="20" rx="2" fill="#f4c752" />
      <rect x="4" y="11" width="32" height="7" rx="2" fill="#ffd877" />
      <rect x="18" y="11" width="4" height="25" fill="#b3121f" />
      <path d="M20 11c-4-7-11-6-9-1 1 2 5 1 9 1zm0 0c4-7 11-6 9-1-1 2-5 1-9 1z" fill="none" stroke="#b3121f" strokeWidth="2.2" />
    </svg>
  );
}
export function TruckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 40" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M4 10h24v18H4zM28 16h9l7 7v5H28z" />
      <circle cx="12" cy="30" r="4" fill="currentColor" stroke="none" />
      <circle cx="36" cy="30" r="4" fill="currentColor" stroke="none" />
      <path d="M8 16h10M8 21h7" />
    </svg>
  );
}
export function CarIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 40" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M6 26v-6l5-9h26l5 9v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 20h36" />
      <circle cx="14" cy="24" r="2" fill="currentColor" />
      <circle cx="34" cy="24" r="2" fill="currentColor" />
      <path d="M10 28v4h6v-4M32 28v4h6v-4M19 15h10" />
    </svg>
  );
}
export function AlarmIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2M4 4 2 6M20 4l2 2" />
    </svg>
  );
}
