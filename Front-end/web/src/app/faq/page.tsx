import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import FaqItem from '@/components/faq/FaqItem';
import { FAQ_CATEGORIES, type FaqCategory } from '@/lib/help/faq';
import { PREORDER_FAQ_GROUP } from '@/lib/help/preOrderFaqs';
import { isPreOrderOn } from '@/lib/preorder/preOrderSwitch';
import { supportHoursText } from '@/lib/supportHours';
import { whatsappLink } from '@/lib/contactInfo';
import { serializeJsonLd } from '@/lib/jsonLd';
import StorePageHeader from '@/components/store/StorePageHeader';

/**
 * /faq — every question in lib/help/faq.ts, grouped, with a way out of each.
 *
 * A server component: the questions are plain HTML <details>, so they open and
 * close with no JavaScript, and every answer is in the first response for
 * crawlers and screen readers. Metadata comes from ./layout.tsx (admin-managed
 * via /admin/seo, per the config-driven SEO system).
 *
 * The FAQPage JSON-LD is built from the same array the page renders, so Google
 * is only ever told what a visitor can read here.
 */
const faqSchema = (categories: FaqCategory[]) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: categories.flatMap((c) => c.faqs).map((f) => ({
    '@type': 'Question',
    name: f.question,
    acceptedAnswer: { '@type': 'Answer', text: f.answer },
  })),
});

/** The page names our hours, which change by date. */
export const revalidate = 300;

export default async function FAQPage() {
  // The pre-order group joins the page and the search data only while pre-orders are on.
  const showPreOrders = PREORDER_FAQ_GROUP.faqs.length > 0 && await isPreOrderOn();
  const categories = showPreOrders ? [...FAQ_CATEGORIES, PREORDER_FAQ_GROUP] : FAQ_CATEGORIES;
  return (
    <div className="sp sh-theme">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqSchema(categories)) }} />
      <StorePageHeader
        crumbs={[{ label: 'Frequently Asked Questions' }]}
        title="Frequently Asked Questions"
        subtitle={<>Quick answers about orders, delivery, returns, fitment and your account.</>}
      />

      <section className="py-10 sm:py-14">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          {/* Jump to a section. */}
          <nav aria-label="FAQ sections" className="mb-10 flex flex-wrap justify-center gap-2">
            {categories.map((c) => (
              <a
                key={c.id}
                href={`#${c.id}`}
                className="rounded-full border border-hairline bg-obsidian px-4 py-2 font-display text-[13px] font-semibold text-ink transition-colors hover:border-gold hover:text-gold"
              >
                {c.title}
              </a>
            ))}
          </nav>

          <div className="space-y-10">
            {categories.map((c) => (
              <section key={c.id} id={c.id} aria-labelledby={`${c.id}-title`} className="scroll-mt-32">
                <h2 id={`${c.id}-title`} className="mb-4 font-display text-xl font-bold tracking-[-0.01em] text-ink">{c.title}</h2>
                <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-obsidian">
                  {c.faqs.map((f) => <FaqItem key={f.id} faq={f} />)}
                </div>
              </section>
            ))}
          </div>

          {/* Still Need Help */}
          <div className="mt-12 rounded-lg border border-gold/30 bg-gold/10 p-8 text-center">
            <h2 className="mb-3 font-display text-xl font-bold tracking-[-0.01em] text-ink">Still need help?</h2>
            <p className="mx-auto mb-6 max-w-xl font-display text-ink/70">
              Can&apos;t find the answer you&apos;re looking for? Our team is here {supportHoursText()}.
            </p>
            <div className="flex flex-col justify-center gap-4 sm:flex-row">
              <Link href="/contact" className="inline-flex items-center justify-center gap-2 rounded-full bg-gold px-6 py-3 font-display font-bold text-white transition-colors hover:opacity-90">
                Contact Us
                <ChevronRight className="h-4 w-4" />
              </Link>
              {/* There is no /support/chat page — WhatsApp is where a person actually answers. */}
              <a href={whatsappLink('Hi, I have a question that the FAQ did not answer.')} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center rounded-full border border-hairline bg-obsidian-raised px-6 py-3 font-display font-bold text-ink/70 transition-colors hover:text-ink">
                Chat on WhatsApp
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
