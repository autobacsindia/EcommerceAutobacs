import Link from 'next/link';
import { NAV, SITE } from '@/content/site';
import { Logo } from './Logo';

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="bg-ink-950 text-ink-300">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Logo dark />
          <p className="mt-4 max-w-sm text-sm leading-relaxed">
            {SITE.name} is the technology company of the{' '}
            <a href={SITE.parentUrl} className="text-white underline-offset-4 hover:underline">
              {SITE.parent}
            </a>{' '}
            group, based in {SITE.city}.
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-2 text-sm">
          {[...NAV, { href: '/contact', label: 'Contact' } as const].map((item) => (
            <Link key={item.href} href={item.href} className="hover:text-white">
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="space-y-2 text-sm">
          <a href={`mailto:${SITE.emails.general}`} className="block hover:text-white">
            {SITE.emails.general}
          </a>
          <a href={`tel:${SITE.phone.tel}`} className="block hover:text-white">
            {SITE.phone.display}
          </a>
          <a href={SITE.linkedin} className="block hover:text-white" rel="noopener" target="_blank">
            LinkedIn
          </a>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-ink-400">
          © {year} {SITE.legalName}. {SITE.name} is a {SITE.parent} company.
        </p>
      </div>
    </footer>
  );
}
