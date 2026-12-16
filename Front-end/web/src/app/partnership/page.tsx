import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  Boxes,
  ChevronDown,
  Clock,
  Headphones,
  PhoneCall,
  Rocket,
  ShieldCheck,
  Truck,
  UserCheck,
  Wrench,
  FileText,
  type LucideIcon,
} from 'lucide-react';

import Eyebrow from '@/components/ui/Eyebrow';
import { buildPageMetadata } from '@/lib/pageSeo';
import { serializeJsonLd } from '@/lib/jsonLd';
import { SUPPORT_PHONE_DISPLAY, SUPPORT_PHONE_TEL, whatsappLink } from '@/lib/contactInfo';
import PartnershipForm from './PartnershipForm';

/**
 * /partnership — B2B lead page for garages, workshops, dealers and retailers.
 *
 * A server component: everything but the form is static HTML (no JS to read
 * it), the FAQ uses <details>, and the hero image is the only priority image.
 * Applications land on the GTM leads sheet as `partner_application` leads.
 *
 * NOT the Partner app (/partner, supplier self-service).
 *
 * Trust facts are only ones the site already states about itself on /about-us
 * (since 2015, 42 fitment points, own sourcing teams, Kochi head office). Do not
 * add numbers or logos here that are not verifiable.
 *
 * SEO: admin override (/admin/seo) → this fallback → site default. The fallback
 * copy mirrors Back-end/server/config/staticPages.js.
 */
export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/partnership', {
    title: 'Become a Partner — Garages, Workshops & Dealers',
    description:
      'Partner with Autobacs India: dealer support, sourcing help, stock visibility, fast dispatch, genuine manufacturer-backed products, warranty and installation guidance. Apply in two minutes.',
  });

const HERO_IMAGE = 'https://img.autobacsindia.com/autobacs/site/hero-performance-vehicle.jpg';

interface Benefit {
  icon: LucideIcon;
  title: string;
  body: string;
}

const BENEFITS: Benefit[] = [
  {
    icon: Headphones,
    title: 'Dedicated dealer support',
    body: 'A team that knows your account and answers when you call — not a ticket queue.',
  },
  {
    icon: Clock,
    title: '24-hour sourcing support',
    body: 'Tell us what your customer needs and we work to find it, even when it is not on the shelf.',
  },
  {
    icon: Boxes,
    title: 'Merchandise & inventory access',
    body: 'See our range and what is in stock before you quote, so you never promise what you cannot get.',
  },
  {
    icon: Truck,
    title: 'Same-day dispatch',
    body: 'Faster processing for partners, with same-day dispatch on eligible in-stock orders.',
  },
  {
    icon: BadgeCheck,
    title: 'Manufacturer assurance',
    body: 'Genuine products with manufacturer-backed quality. No replicas, no grey-market guesswork.',
  },
  {
    icon: ShieldCheck,
    title: 'Warranty guidance',
    body: 'Clear help with warranty questions and claims, so your customer is looked after and so are you.',
  },
  {
    icon: Wrench,
    title: 'Installation knowledge',
    body: 'Technical guidance and fitment support from a team that has been building vehicles for a decade.',
  },
];

const GROWTH = [
  {
    title: 'Better products on your shelf',
    body: 'Offer international aftermarket brands your customers already search for, sourced and imported by us — not through three middlemen.',
  },
  {
    title: 'Support behind every sale',
    body: 'Fitment questions, warranty claims, a part you cannot find — you have a team to call, so a tricky job does not become a lost customer.',
  },
  {
    title: 'Customers who come back',
    body: 'Genuine parts, fitted right, with someone standing behind them. That is what turns a one-off job into a regular customer.',
  },
];

const STEPS: Benefit[] = [
  { icon: FileText, title: 'Apply', body: 'Fill in the short form below. It takes about two minutes.' },
  { icon: PhoneCall, title: 'We call you', body: 'Our team calls to understand your business and what you need.' },
  { icon: Rocket, title: 'You are onboarded', body: 'We set you up and you start ordering, with support from day one.' },
];

// Facts the site already states about itself on /about-us — nothing invented.
const TRUST = [
  { value: 'Since 2015', label: 'In the Indian aftermarket' },
  { value: '42', label: 'Collaborated fitment points across India' },
  { value: 'Bangkok & China', label: 'Our own sourcing teams' },
  { value: 'Kochi', label: 'Head office, with a warehouse in North India' },
];

const FAQS = [
  {
    q: 'Who can apply?',
    a: 'Garages, workshops, dealers, accessory retailers and any automotive business that wants to supply or fit the products we carry. Tell us about your business in the form and we will take it from there.',
  },
  {
    q: 'Do I need a GSTIN to apply?',
    a: 'No. GSTIN is optional on the application. If you have one, adding it helps us set up your account faster.',
  },
  {
    q: 'What happens after I apply?',
    a: 'Our team calls you on the number you give us to understand your business, the brands and categories you are interested in, and how we can work together.',
  },
  {
    q: 'Is this the same as the supplier app?',
    a: 'No. This page is for businesses that want to buy from, fit or sell for Autobacs India. Suppliers who sell to us use a separate supplier account.',
  },
  {
    q: 'Can you help with fitment and warranty?',
    a: 'Yes. Partners get technical and installation guidance, and help with warranty questions and claims.',
  },
];

const FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQS.map((f) => ({
    '@type': 'Question',
    name: f.q,
    acceptedAnswer: { '@type': 'Answer', text: f.a },
  })),
};

const heading = 'font-display text-[clamp(1.6rem,3vw,2.4rem)] font-bold uppercase leading-[1.08] tracking-[-0.01em] text-ink';
const body = 'font-display leading-relaxed text-ink/70';

export default function PartnershipPage() {
  return (
    <div className="min-h-screen bg-obsidian-deep text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(FAQ_SCHEMA) }} />

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden" data-testid="partnership-hero">
        <Image
          src={HERO_IMAGE}
          alt=""
          aria-hidden
          fill
          priority
          sizes="100vw"
          className="object-cover"
        />
        <div className="absolute inset-0 bg-linear-to-br from-white/95 via-white/88 to-gold/25" />
        <div className="absolute inset-0 bg-linear-to-t from-obsidian-deep via-transparent to-transparent" />
        <div className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 md:py-24 lg:px-8">
          <Eyebrow className="mb-4">For garages, workshops & dealers</Eyebrow>
          <h1 className="max-w-3xl font-display text-[clamp(2.1rem,5vw,3.6rem)] font-bold uppercase leading-[1.04] tracking-[-0.01em] text-ink">
            Grow your business with <span className="text-gold">Autobacs India</span>
          </h1>
          <p className={`${body} mt-6 max-w-2xl text-lg md:text-xl`}>
            Genuine aftermarket parts, a team behind every sale, and the stock, sourcing and fitment
            support to serve your customers better.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <a
              href="#apply"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-gold px-7 py-3.5 font-display text-[15px] font-bold text-white transition hover:opacity-90"
            >
              Apply now <ArrowRight className="h-4 w-4" aria-hidden />
            </a>
            <a
              href={`tel:${SUPPORT_PHONE_TEL}`}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-hairline bg-obsidian px-7 py-3.5 font-display text-[15px] font-semibold text-ink transition hover:border-gold"
            >
              <PhoneCall className="h-4 w-4 text-gold" aria-hidden /> Call {SUPPORT_PHONE_DISPLAY}
            </a>
          </div>
        </div>
      </section>

      {/* ── Trust strip ──────────────────────────────────────────────────── */}
      <section aria-label="About Autobacs India" className="border-y border-hairline bg-obsidian">
        <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-x-6 gap-y-6 px-4 py-8 sm:px-6 md:grid-cols-4 lg:px-8">
          {TRUST.map((t) => (
            <div key={t.label}>
              <dt className="sr-only">{t.label}</dt>
              <dd className="font-display text-xl font-bold text-gold md:text-2xl">{t.value}</dd>
              <dd className="mt-1 font-display text-sm text-ink/70">{t.label}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* ── Benefits ─────────────────────────────────────────────────────── */}
      <section className="py-16 md:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <Eyebrow className="mb-3">What partners get</Eyebrow>
          <h2 className={`${heading} mb-10`}>Everything you need to sell and fit with confidence</h2>
          <ul data-testid="partnership-benefits" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {BENEFITS.map(({ icon: Icon, title, body: text }) => (
              <li key={title} className="h-full rounded-xl border border-hairline bg-obsidian p-6">
                <span className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-lg bg-gold/10">
                  <Icon className="h-5 w-5 text-gold" aria-hidden />
                </span>
                <h3 className="mb-2 font-display text-lg font-bold text-ink">{title}</h3>
                <p className={`${body} text-sm`}>{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── How partnering grows your business ──────────────────────────── */}
      <section className="border-y border-hairline bg-obsidian py-16 md:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <Eyebrow className="mb-3">Why it works</Eyebrow>
          <h2 className={`${heading} mb-10`}>How partnering grows your business</h2>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
            {GROWTH.map((g, i) => (
              <article key={g.title} className="border-l-2 border-gold pl-5">
                <p className="mb-2 font-display text-sm font-semibold text-gold">0{i + 1}</p>
                <h3 className="mb-2 font-display text-lg font-bold text-ink">{g.title}</h3>
                <p className={`${body} text-sm`}>{g.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── Steps ────────────────────────────────────────────────────────── */}
      <section className="py-16 md:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <Eyebrow className="mb-3">Simple to start</Eyebrow>
          <h2 className={`${heading} mb-10`}>Three steps to partnership</h2>
          <ol className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body: text }, i) => (
              <li key={title} className="relative rounded-xl border border-hairline bg-obsidian p-6">
                <span className="absolute right-5 top-5 font-display text-4xl font-bold text-gold/15" aria-hidden>
                  {i + 1}
                </span>
                <Icon className="mb-4 h-6 w-6 text-gold" aria-hidden />
                <h3 className="mb-1 font-display text-lg font-bold text-ink">
                  <span className="sr-only">Step {i + 1}: </span>{title}
                </h3>
                <p className={`${body} text-sm`}>{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── Application form ─────────────────────────────────────────────── */}
      <section id="apply" className="scroll-mt-24 border-y border-hairline bg-obsidian py-16 md:py-20">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1fr_1.4fr] lg:gap-16 lg:px-8">
          <div>
            <Eyebrow className="mb-3">Apply now</Eyebrow>
            <h2 className={`${heading} mb-5`}>Tell us about your business</h2>
            <p className={`${body} mb-6`}>
              Fill in the form and our team will call you. Prefer to talk first?
            </p>
            <ul className="space-y-3 font-display text-sm">
              <li>
                <a href={`tel:${SUPPORT_PHONE_TEL}`} className="inline-flex items-center gap-2 font-semibold text-gold hover:underline">
                  <PhoneCall className="h-4 w-4" aria-hidden /> {SUPPORT_PHONE_DISPLAY}
                </a>
              </li>
              <li>
                <a
                  href={whatsappLink('Hi Autobacs India! I would like to become a partner.')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 font-semibold text-gold hover:underline"
                >
                  <UserCheck className="h-4 w-4" aria-hidden /> Message us on WhatsApp
                </a>
              </li>
            </ul>
          </div>
          <div className="relative rounded-2xl border border-hairline bg-obsidian-deep p-5 sm:p-8">
            <PartnershipForm />
          </div>
        </div>
      </section>

      {/* ── FAQ ──────────────────────────────────────────────────────────── */}
      <section className="py-16 md:py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <Eyebrow className="mb-3">Questions</Eyebrow>
          <h2 className={`${heading} mb-8`}>Partnership FAQ</h2>
          <div className="divide-y divide-hairline rounded-xl border border-hairline bg-obsidian">
            {FAQS.map((f) => (
              <details key={f.q} className="group p-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display font-semibold text-ink">
                  {f.q}
                  <ChevronDown className="h-4 w-4 shrink-0 text-gold transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <p className={`${body} mt-3 text-sm`}>{f.a}</p>
              </details>
            ))}
          </div>
          <p className={`${body} mt-8 text-center text-sm`}>
            Looking for something else? <Link href="/contact" className="text-gold underline underline-offset-4">Contact us</Link>{' '}
            or <Link href="/about-us" className="text-gold underline underline-offset-4">read our story</Link>.
          </p>
        </div>
      </section>
    </div>
  );
}
