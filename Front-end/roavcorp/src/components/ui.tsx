import Link from 'next/link';
import type { ReactNode } from 'react';

export function Container({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto max-w-6xl px-5 ${className}`}>{children}</div>;
}

export function Eyebrow({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${dark ? 'text-azure-300' : 'text-azure-600'}`}>
      {children}
    </p>
  );
}

/** Dark band at the top of inner pages. */
export function PageHero({ eyebrow, title, intro }: { eyebrow: string; title: string; intro: string }) {
  return (
    <section className="relative overflow-hidden bg-ink-950 text-white">
      <div aria-hidden className="hero-grid absolute inset-0" />
      <div aria-hidden className="absolute -top-40 right-0 h-96 w-96 rounded-full bg-azure-500/25 blur-3xl" />
      <Container className="relative py-16 md:py-24">
        <Eyebrow dark>{eyebrow}</Eyebrow>
        <h1 className="mt-4 max-w-3xl text-4xl font-bold md:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-ink-300">{intro}</p>
      </Container>
    </section>
  );
}

export function Section({ children, muted = false, className = '' }: { children: ReactNode; muted?: boolean; className?: string }) {
  return (
    <section className={`${muted ? 'bg-ink-50' : 'bg-white'} py-16 md:py-24 ${className}`}>
      <Container>{children}</Container>
    </section>
  );
}

type ButtonProps = { href: string; children: ReactNode; variant?: 'primary' | 'ghost' | 'light' };

/** Internal paths use Next links; full URLs, mailto: and tel: use a plain <a>. */
export function Button({ href, children, variant = 'primary' }: ButtonProps) {
  const styles = {
    primary: 'bg-azure-600 text-white hover:bg-azure-700',
    light: 'bg-white text-ink-950 hover:bg-azure-50',
    ghost: 'border border-current/25 hover:border-current',
  }[variant];
  const cls = `inline-flex items-center gap-2 rounded-full px-5 py-3 text-sm font-semibold transition-colors ${styles}`;
  if (href.startsWith('/')) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  const external = href.startsWith('http');
  return (
    <a href={href} className={cls} {...(external ? { target: '_blank', rel: 'noopener' } : {})}>
      {children}
    </a>
  );
}

export function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}
