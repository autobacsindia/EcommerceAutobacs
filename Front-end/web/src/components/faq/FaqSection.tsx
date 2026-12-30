import { useId } from 'react';
import Link from 'next/link';
import { faqsFor, type FaqPlace } from '@/lib/help/faq';
import FaqItem from './FaqItem';

/**
 * A short FAQ strip for one page. The questions and answers come from
 * lib/help/faq.ts (FAQ_PLACES says which page shows which), so no page can state a
 * policy its own way.
 *
 * No FAQPage JSON-LD here: Google wants that markup on one page only, and /faq has it.
 */
export default function FaqSection({
  place, title = 'Common questions', inDialog = false, className = '',
}: {
  place: FaqPlace;
  title?: string;
  /** Inside a dialog: smaller heading, and links open in a new tab so the form is kept. */
  inDialog?: boolean;
  className?: string;
}) {
  const headingId = useId();
  const Heading = inDialog ? 'h4' : 'h2';
  const allCls = 'shrink-0 font-display text-[13px] font-semibold text-gold underline-offset-4 hover:underline';
  return (
    <section aria-labelledby={headingId} data-testid={`faq-${place}`} className={className}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <Heading id={headingId} className={`font-display font-bold tracking-[-0.01em] text-ink ${inDialog ? 'text-sm' : 'text-xl'}`}>{title}</Heading>
        {inDialog
          ? <a href="/faq" target="_blank" rel="noopener noreferrer" className={allCls}>All FAQs</a>
          : <Link href="/faq" className={allCls}>All FAQs</Link>}
      </div>
      <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-obsidian">
        {faqsFor(place).map((f) => <FaqItem key={f.id} faq={f} newTab={inDialog} />)}
      </div>
    </section>
  );
}
