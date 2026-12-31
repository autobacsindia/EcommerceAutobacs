import Link from 'next/link';

/**
 * Home-page banner for the Installer Finder. Static (no fetch), so it adds no
 * request or layout shift to the home page; the artwork is inline SVG drawn in
 * the theme tokens, so the dark and festive themes recolour it too.
 *
 * The card sits on a SOLID card colour. The festive themes make --g-50/--g-100
 * translucent; the first version used them as the whole background and the
 * dark festive page showed through behind the text.
 */
const PINS: Array<[number, number, number]> = [
  // x, y, delay (s) — a loose scatter, not a real map.
  [118, 70, 0], [182, 58, 0.4], [150, 112, 0.8], [210, 128, 0.2], [96, 140, 1.0],
  [160, 168, 0.6], [128, 206, 1.2], [196, 196, 0.3], [236, 92, 0.9], [110, 244, 0.5],
];

const STATS = [
  { title: 'All India', text: 'One map, every state', icon: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14' },
  { title: '1 tap', text: 'Call, WhatsApp or directions', icon: 'M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2' },
  { title: 'Near me', text: 'Nearest partners first', icon: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z' },
];

export default function InstallerHomeSection() {
  return (
    <section className="st-card if-home" aria-labelledby="if-home-title">
      <div className="if-home-text">
        <span className="if-home-eyebrow">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />
          </svg>
          Fitting partners
        </span>
        <h2 id="if-home-title" className="if-home-title">Find an installer near you</h2>
        <p className="if-home-sub">
          Bought an upgrade? Get it fitted right. See every Autobacs fitting partner on one map of India,
          then call, WhatsApp or get directions in a tap.
        </p>
        <ul className="if-home-stats">
          {STATS.map((s) => (
            <li key={s.title}>
              <span className="if-home-stat-ico" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={s.icon} /></svg>
              </span>
              <span className="if-home-stat-txt">
                <b>{s.title}</b>
                <span>{s.text}</span>
              </span>
            </li>
          ))}
        </ul>
        <Link href="/installers" className="sh-btn sh-btn-primary sh-btn-lg if-home-cta">
          Find an installer
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </Link>
      </div>
      <div className="if-home-art" aria-hidden="true">
        <svg viewBox="0 0 340 300" role="presentation">
          <defs>
            <pattern id="if-grid" width="22" height="22" patternUnits="userSpaceOnUse">
              <path d="M22 0H0V22" fill="none" style={{ stroke: 'var(--line)' }} strokeWidth="1" />
            </pattern>
          </defs>
          <rect x="20" y="20" width="300" height="260" rx="22" style={{ fill: 'var(--card)', stroke: 'var(--line)' }} />
          <rect x="20" y="20" width="300" height="260" rx="22" fill="url(#if-grid)" />
          <path d="M60 230 C 110 180, 140 210, 180 150 S 260 90, 290 60" fill="none" style={{ stroke: 'var(--g-ink)' }} strokeOpacity="0.4" strokeWidth="3" strokeDasharray="6 8" />
          {PINS.map(([x, y, d], i) => (
            <g key={i} transform={`translate(${x} ${y})`}>
              <g className="if-home-pin" style={{ animationDelay: `${d}s` }}>
                <ellipse cx="0" cy="1" rx="7" ry="2.5" fill="#000" opacity="0.12" />
                <path d="M0 0c-9 0-16 7-16 16 0 12 16 26 16 26s16-14 16-26C16 7 9 0 0 0z" transform="translate(0 -42)" style={{ fill: 'var(--g)' }} stroke="#fff" strokeWidth="2.5" />
                <circle cx="0" cy="-26" r="5" fill="#fff" />
              </g>
            </g>
          ))}
          <g transform="translate(250 230)">
            <circle r="26" fill="#1a73e8" opacity="0.18" className="if-home-ping" />
            <circle r="9" fill="#1a73e8" stroke="#fff" strokeWidth="3" />
          </g>
        </svg>
        {/* What a visitor can do once they find one — all three are real actions on /installers. */}
        <ul className="if-home-chips">
          <li><span className="if-chip-dot if-chip-call" />Call</li>
          <li><span className="if-chip-dot if-chip-wa" />WhatsApp</li>
          <li><span className="if-chip-dot if-chip-dir" />Directions</li>
        </ul>
      </div>
    </section>
  );
}
