import { PageHero, Section } from '@/components/ui';
import { SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';

export const metadata = pageMeta('/contact', 'Contact', 'Contact Roavcorp by email, phone or WhatsApp. Kochi, India.');

const CHANNELS = [
  { label: 'Email', value: SITE.emails.general, href: `mailto:${SITE.emails.general}`, note: 'Projects, partnerships, anything else' },
  { label: 'Phone', value: SITE.phone.display, href: `tel:${SITE.phone.tel}`, note: SITE.hours },
  { label: 'WhatsApp', value: 'Chat with us', href: SITE.phone.whatsapp, note: 'Quickest for short questions' },
];

export default function ContactPage() {
  return (
    <>
      <PageHero eyebrow="Contact" title="Let's talk." intro="Tell us what you need built, or what slows your team down. We reply within 2 working days." />
      <Section>
        <ul className="grid gap-5 md:grid-cols-3">
          {CHANNELS.map((c) => (
            <li key={c.label}>
              <a
                href={c.href}
                {...(c.href.startsWith('http') ? { target: '_blank', rel: 'noopener' } : {})}
                className="block h-full rounded-2xl border border-ink-100 p-7 shadow-card transition-colors hover:border-azure-300"
              >
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-azure-600">{c.label}</p>
                <p className="mt-3 break-words font-display text-xl font-semibold">{c.value}</p>
                <p className="mt-2 text-sm text-ink-500">{c.note}</p>
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-12 rounded-2xl bg-ink-50 p-7">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-500">Office</p>
          <p className="mt-2 font-semibold">{SITE.address}</p>
          <p className="mt-1 text-sm text-ink-500">{SITE.hours}</p>
        </div>
      </Section>
    </>
  );
}
