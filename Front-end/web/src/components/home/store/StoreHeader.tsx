'use client';

import { useEffect, useState } from 'react';
import ThemeToggle from '@/components/theme/ThemeToggle';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import Img from '../redesign/Img';
import { brand } from '../redesign/homeContent';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import { loginHref } from '@/lib/utils';
import { SUPPORT_PHONE_TEL, whatsappLink } from '@/lib/contactInfo';
import VehiclePicker from './VehiclePicker';
import SiteLiveCount from '@/components/live/SiteLiveCount';
import StoreSearch from './StoreSearch';
import { useFestivalChrome } from '@/components/festival/FestivalThemeContext';
import { GiftIcon, PineCorner, SantaHat } from '@/components/festival/ChristmasArt';
import { festivalVars } from '@/components/festival/festivalStyle';
import './store.css';

/** A department link: the home page passes StoreCategory, other pages the nav list. */
export type HeaderCategory = { name: string; href: string; slug?: string };

function TopIcon({ d }: { d: string }) {
  return <svg className="nyc-top-ico" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

/**
 * Dark top bar (the white Autobacs logo needs it), Amazon-style: logo · vehicle ·
 * big search · account & orders · cart. Under it, the green category bar. On phones:
 * menu · logo · account · cart, then a full-width search, then the vehicle chip.
 */
export default function StoreHeader({ categories }: { categories: HeaderCategory[] }) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const { isAuthenticated, user } = useAuth();
  const { itemCount } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);


  const firstName = (user?.name || '').trim().split(/\s+/)[0];
  const accountHref = isAuthenticated ? '/profile' : loginHref('/profile');
  const cartLabel = itemCount > 0 ? `Cart, ${itemCount} item${itemCount === 1 ? '' : 's'}` : 'Cart';

  // Festival pill at the front of the bar (null outside the admin festival window).
  // Chrome, not the full festival: at checkout a Christmas theme dresses the header
  // too (calm — no motion), so the store looks the same all the way to payment.
  const fxTokens = useFestivalChrome();
  const festival = fxTokens ? { tokens: fxTokens } : null;
  const xmas = fxTokens?.style === 'christmas';
  // New Year: white top bar, so it takes the dark-ink logo and icon links (owner's design).
  const newYear = fxTokens?.style === 'newyear';
  const barLinks = [
    { label: "Today's Deals", href: '/offers' },
    ...categories.slice(0, 9).map((c) => ({ label: c.name, href: c.href })),
    { label: 'Vehicle Makes', href: '/vehicles' },
  ];
  // The department you are in is underlined, so the bar doubles as a "you are here".
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="sh-header" data-fx-style={festival?.tokens.style}>
      {xmas && (
        <>
          <PineCorner className="xmc-corner xmc-corner-l" />
          <PineCorner className="xmc-corner xmc-corner-r" flip />
        </>
      )}
      <div className="sh-top">
        <button type="button" className="sh-burger" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <span /><span /><span />
        </button>
        <Link href="/" className="sh-logo" aria-label={brand.logoAlt}>
          <Img src={brand.logo} alt={brand.logoAlt} className="sh-logo-img" sizes="(max-width: 768px) 140px, 190px" width={960} height={226} priority />
          {newYear && <Img src={brand.logoOnLight} alt="" className="sh-logo-img nyc-logo" sizes="(max-width: 768px) 140px, 190px" width={960} height={226} priority />}
          {xmas && <SantaHat className="xmc-logo-hat" />}
        </Link>
        <span className="sh-divider sh-only-desktop" aria-hidden="true" />
        <div className="sh-only-desktop"><VehiclePicker /></div>
        <Link href={accountHref} className="sh-account">
          {newYear && <TopIcon d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.5-4 3.5-6 7.5-6s7 2 7.5 6" />}
          <span className="sh-small">{newYear ? firstName || 'Account' : isAuthenticated ? `Hello, ${firstName || 'there'}` : 'Hello, sign in'}</span>
          <span className="sh-big">Account &amp; Lists</span>
        </Link>
        <Link href="/orders" className="sh-orders sh-only-desktop">
          <span className="sh-small">Returns</span>
          <span className="sh-big">&amp; Orders</span>
        </Link>
        <StoreSearch />
        {newYear && (
          <>
            <Link href="/track" className="nyc-top-link sh-only-desktop"><TopIcon d="M5 5h14v14H5zM9 5v5l3-1.8 3 1.8V5" /><span>Track Order</span></Link>
            <Link href="/wishlist" className="nyc-top-link sh-only-desktop"><TopIcon d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z" /><span>Wishlist</span></Link>
          </>
        )}
        {/* Desktop only. On a 360px phone the top row is logo + account +
            toggle + cart, and the toggle pushed the cart onto a second line —
            a preference control must never cost the cart its place. Phones get
            it in the drawer instead. */}
        <ThemeToggle className="sh-theme-toggle sh-only-desktop" />
        <Link href="/cart" className="sh-cart" aria-label={cartLabel}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2" /><circle cx="9.5" cy="19.5" r="1.4" /><circle cx="17" cy="19.5" r="1.4" /></svg>
          <span className="sh-cart-count" aria-hidden="true">{itemCount > 99 ? '99+' : itemCount}</span>
        </Link>
      </div>

      {/* Phones: vehicle chip on its own row, under the search */}
      <div className="sh-mobile-vehicle relative"><VehiclePicker variant="bar" /><SiteLiveCount place="header" /></div>

      <nav className="sh-bar" aria-label="Shop departments">
        <button type="button" className="sh-bar-all" onClick={() => setMenuOpen(true)}>
          <span className="sh-bar-burger" aria-hidden="true"><span /><span /><span /></span> All
        </button>
        <span className="sh-bar-sep" aria-hidden="true" />
        {festival && (
          <Link href="/offers" className="sh-bar-fx" data-fx-style={festival.tokens.style} style={festivalVars(festival.tokens)} data-testid="festive-nav">
            {newYear ? <GiftIcon className="nyc-nav-gift" /> : <span aria-hidden="true">{festival.tokens.icons.lamp}</span>} {festival.tokens.home.navLabel}
          </Link>
        )}
        {barLinks.map((l) => (
          <Link key={l.label} href={l.href} className={isActive(l.href) ? 'is-active' : undefined} aria-current={isActive(l.href) ? 'page' : undefined}>
            {l.label}
          </Link>
        ))}
        <Link href="/installers" className={`sh-bar-installers${isActive('/installers') ? ' is-active' : ''}`} aria-current={isActive('/installers') ? 'page' : undefined}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
          Find an Installer
        </Link>
        <Link href="/track" className={`sh-bar-track${isActive('/track') ? ' is-active' : ''}`}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h11v9H3zM14 9h4l3 3v3h-7" /><circle cx="7" cy="17" r="1.8" /><circle cx="17" cy="17" r="1.8" /></svg>
          Track Order
        </Link>
      </nav>

      {/* Portalled to <body>: the sticky header is its own stacking context, which would
          otherwise cap the drawer under the floating WhatsApp / call / Need-help buttons. */}
      {menuOpen && createPortal(
        <div className="sh-theme sh-drawer-wrap" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="sh-drawer-scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
          <div className="sh-drawer">
            <div className="sh-drawer-head">
              <Link href={accountHref} onClick={() => setMenuOpen(false)}>
                {isAuthenticated ? `Hello, ${firstName || 'there'}` : 'Hello, sign in'}
              </Link>
              <button type="button" className="sh-drawer-close" aria-label="Close menu" onClick={() => setMenuOpen(false)}>✕</button>
            </div>
            <div className="sh-drawer-body">
              <p className="sh-drawer-title">Shop by category</p>
              {categories.map((c) => (
                <Link key={c.slug || c.href} href={c.href} onClick={() => setMenuOpen(false)}>{c.name}</Link>
              ))}
              <p className="sh-drawer-title">Help &amp; offers</p>
              <Link href="/offers" onClick={() => setMenuOpen(false)}>Today&apos;s Deals</Link>
              <Link href="/vehicles" onClick={() => setMenuOpen(false)}>Vehicle Makes</Link>
              <Link href="/installers" onClick={() => setMenuOpen(false)}>Find an Installer</Link>
              <Link href="/track" onClick={() => setMenuOpen(false)}>Track Order</Link>
              <Link href="/orders" onClick={() => setMenuOpen(false)}>Returns &amp; Orders</Link>
              <Link href="/wishlist" onClick={() => setMenuOpen(false)}>Wishlist</Link>
              <Link href="/consultation" onClick={() => setMenuOpen(false)}>Consult a specialist</Link>
              <p className="sh-drawer-title">Appearance</p>
              <div className="sh-drawer-theme">
                <span>Dark theme</span>
                <ThemeToggle className="sh-drawer-theme-btn" />
              </div>
              <div className="sh-drawer-contact">
                <a href={`tel:${SUPPORT_PHONE_TEL}`} className="sh-btn sh-btn-outline">Call us</a>
                <a href={whatsappLink('Hi, I need help choosing a part.')} className="sh-btn sh-btn-wa" target="_blank" rel="noopener noreferrer">WhatsApp</a>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </header>
  );
}
