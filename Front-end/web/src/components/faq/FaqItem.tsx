import Link from 'next/link';
import { ArrowRight, ChevronDown } from 'lucide-react';
import HelpfulVote from './HelpfulVote';
import type { Faq, FaqLink } from '@/lib/help/faq';

/**
 * One question that opens on a tap. Plain <details>, so the answer opens with no
 * JavaScript and is in the first response; only "Was this helpful?" needs it. Used by /faq and every FAQ strip.
 *
 * `newTab`: links open in a new tab. For dialogs, where following a link would throw
 * away a half-filled cancel or return form.
 */
function AnswerLink({ link, newTab }: { link: FaqLink; newTab: boolean }) {
  const cls = 'inline-flex items-center gap-1.5 rounded-full border border-gold/40 bg-gold/10 px-3.5 py-1.5 font-display text-[13px] font-semibold text-gold transition-colors hover:bg-gold/20';
  const inner = <>{link.label}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></>;
  return newTab || /^https?:/.test(link.href)
    ? <a href={link.href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>
    : <Link href={link.href} className={cls}>{inner}</Link>;
}

export default function FaqItem({ faq, newTab = false }: { faq: Faq; newTab?: boolean }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-display text-[15px] font-semibold text-ink transition-colors hover:bg-obsidian-raised [&::-webkit-details-marker]:hidden">
        {faq.question}
        <ChevronDown className="h-5 w-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="px-5 pb-5">
        <p className="font-display text-sm leading-relaxed text-ink/75">{faq.answer}</p>
        {!!faq.links?.length && (
          <div className="mt-3 flex flex-wrap gap-2">
            {faq.links.map((l) => <AnswerLink key={l.href} link={l} newTab={newTab} />)}
          </div>
        )}
        <HelpfulVote item={faq.id} newTab={newTab} className="mt-4 border-t border-hairline pt-3" />
      </div>
    </details>
  );
}
