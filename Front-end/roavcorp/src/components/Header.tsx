'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { NAV } from '@/content/site';
import { Logo } from './Logo';

export function Header() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Close the phone menu after navigating.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-ink-100 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Logo priority />
        <nav aria-label="Main" className="hidden items-center gap-7 md:flex">
          {NAV.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`text-sm font-medium transition-colors ${active ? 'text-azure-600' : 'text-ink-600 hover:text-ink-950'}`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/contact"
            className="rounded-full bg-ink-950 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-azure-600"
          >
            Contact
          </Link>
        </nav>
        <button
          type="button"
          className="-mr-2 rounded-lg p-2 text-ink-900 md:hidden"
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((v) => !v)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Main" className="border-t border-ink-100 bg-white px-5 pb-5 md:hidden">
          {[...NAV, { href: '/contact', label: 'Contact' } as const].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="block border-b border-ink-100 py-3 text-base font-medium text-ink-800"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
