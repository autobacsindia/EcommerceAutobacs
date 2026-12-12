import Link from 'next/link';

/**
 * Home-page banner for the Installer Finder. Static (no fetch), so it adds no
 * request or layout shift to the home page; the artwork is inline SVG in the
 * store's own greens, so the dark and festive themes recolour it too.
 */
const PINS: Array<[number, number, number]> = [
  // x, y, delay (s) — a loose scatter, not a real map.
  [118, 70, 0], [182, 58, 0.4], [150, 112, 0.8], [210, 128, 0.2], [96, 140, 1.0],
  [160, 168, 0.6], [128, 206, 1.2], [196, 196, 0.3], [236, 92, 0.9], [110, 244, 0.5],
];

export default function InstallerHomeSection() {
  return (
    <section className="st-card if-home" aria-labelledby="if-home-title">
      <div className="if-home-text">
        <span className="if-h2">Fitting partners</span>
        <h2 id="if-home-title" className="if-home-title">Find an installer near you</h2>
        <p className="if-home-sub">
          Bought an upgrade? Get it fitted right. See every Autobacs fitting partner on one map of India,
          then call, WhatsApp or get directions in a tap.
        </p>
        <ul className="if-home-stats">
          <li><b>All India</b><span>One map, every state</span></li>
          <li><b>1 tap</b><span>Directions on Google Maps</span></li>
          <li><b>Near me</b><span>Nearest first</span></li>
        </ul>
        <Link href="/installers" className="sh-btn sh-btn-primary sh-btn-lg">Find an installer</Link>
      </div>
      <div className="if-home-art" aria-hidden="true">
        <svg viewBox="0 0 340 300" role="presentation">
          <defs>
            <pattern id="if-grid" width="22" height="22" patternUnits="userSpaceOnUse">
              <path d="M22 0H0V22" fill="none" style={{ stroke: 'var(--g-100)' }} strokeWidth="1" />
            </pattern>
          </defs>
          <rect x="20" y="20" width="300" height="260" rx="22" fill="url(#if-grid)" style={{ stroke: 'var(--g-100)' }} />
          <path d="M60 230 C 110 180, 140 210, 180 150 S 260 90, 290 60" fill="none" style={{ stroke: 'var(--g)' }} strokeOpacity="0.35" strokeWidth="3" strokeDasharray="6 8" />
          {PINS.map(([x, y, d], i) => (
            <g key={i} transform={`translate(${x} ${y})`}>
              <g className="if-home-pin" style={{ animationDelay: `${d}s` }}>
                <path d="M0 0c-9 0-16 7-16 16 0 12 16 26 16 26s16-14 16-26C16 7 9 0 0 0z" transform="translate(0 -42)" style={{ fill: 'var(--g)' }} stroke="#fff" strokeWidth="2.5" />
                <circle cx="0" cy="-26" r="5" fill="#fff" />
              </g>
            </g>
          ))}
          <g transform="translate(250 230)">
            <circle r="26" style={{ fill: 'var(--g)' }} opacity="0.12" className="if-home-ping" />
            <circle r="9" fill="#1a73e8" stroke="#fff" strokeWidth="3" />
          </g>
        </svg>
      </div>
    </section>
  );
}
