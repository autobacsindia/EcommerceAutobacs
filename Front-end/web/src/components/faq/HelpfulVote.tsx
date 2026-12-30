'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { MessageCircle, ThumbsDown, ThumbsUp } from 'lucide-react';
import { whatsappLink } from '@/lib/contactInfo';
import { HELPFUL_COMMENT_MAX, savedAnswer, sendHelpful, type HelpfulItem } from '@/lib/help/helpful';

/**
 * "Was this helpful?" Yes / No, with an optional comment. After a No it offers a person.
 *
 * It never gets in the way: nothing is sent until a tap, the page does not wait for it,
 * and when saving fails the buttons simply come back with a short note. Buttons, not a
 * <form>, because it also sits inside the cancel form.
 */
type Step = 'ask' | 'answered' | 'commented';

const chip = 'inline-flex min-h-9 items-center gap-1.5 rounded-full border border-hairline bg-obsidian px-3.5 py-1.5 font-display text-[13px] font-semibold text-ink transition-colors hover:border-gold hover:text-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-gold disabled:opacity-50';

export default function HelpfulVote({
  item, question = 'Was this helpful?', newTab = false, className = '',
}: {
  item: HelpfulItem;
  question?: string;
  /** Inside a dialog: the Contact link must not throw away a half-filled form. */
  newTab?: boolean;
  className?: string;
}) {
  const [step, setStep] = useState<Step>('ask');
  const [helpful, setHelpful] = useState<boolean | null>(null);
  const [writing, setWriting] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  // Answered before in this browser: say thanks instead of asking again. Read after mount,
  // so the server's HTML and the first render match.
  useEffect(() => {
    const before = savedAnswer(item);
    if (before === null) return;
    setHelpful(before);
    setStep('commented');
  }, [item]);

  const vote = async (answer: boolean) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setHelpful(answer);
    setStep('answered');
    setWriting(!answer);
    const ok = await sendHelpful(item, answer);
    setBusy(false);
    if (!ok) {
      setStep('ask');
      setFailed(true);
      return;
    }
    box.current?.scrollIntoView?.({ block: 'nearest' });
  };

  const send = async () => {
    const text = comment.trim();
    if (!text || busy || helpful === null) return;
    setBusy(true);
    setFailed(false);
    const ok = await sendHelpful(item, helpful, text);
    setBusy(false);
    if (ok) setStep('commented');
    else setFailed(true);
  };

  return (
    <div ref={box} data-testid={`helpful-${item}`} className={`font-display text-[13px] text-ink-muted ${className}`}>
      {step === 'ask' ? (
        <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-2">
          <span id={id}>{question}</span>
          <span className="flex gap-2">
            <button type="button" className={chip} onClick={() => void vote(true)}><ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />Yes</button>
            <button type="button" className={chip} onClick={() => void vote(false)}><ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />No</button>
          </span>
        </div>
      ) : (
        <div className="space-y-2.5">
          <p role="status" className="text-ink">
            {step === 'commented' || helpful ? 'Thanks for your answer.' : 'Sorry about that. Our team can help you.'}
          </p>

          {!helpful && (
            <div className="flex flex-wrap gap-2">
              <a href={whatsappLink('Hi, I need help with something on your website.')} target="_blank" rel="noopener noreferrer" className={chip}>
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />WhatsApp us
              </a>
              {newTab
                ? <a href="/contact" target="_blank" rel="noopener noreferrer" className={chip}>Contact us</a>
                : <Link href="/contact" className={chip}>Contact us</Link>}
            </div>
          )}

          {step === 'answered' && !writing && (
            <button type="button" className="font-semibold text-gold underline-offset-4 hover:underline" onClick={() => setWriting(true)}>Add a comment</button>
          )}
          {step === 'answered' && writing && (
            <div className="space-y-2">
              <label htmlFor={`${id}-c`} className="block">{helpful ? 'What helped?' : 'What was missing?'} (optional, no phone numbers or order details please)</label>
              <textarea
                id={`${id}-c`}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={HELPFUL_COMMENT_MAX}
                rows={2}
                className="block w-full rounded-lg border border-hairline bg-obsidian px-3 py-2 text-[16px] text-ink focus:border-gold focus:outline-none sm:text-sm"
              />
              <button type="button" className={chip} disabled={busy || !comment.trim()} onClick={() => void send()}>Send comment</button>
            </div>
          )}
        </div>
      )}
      {failed && <p role="alert" className="mt-2">That could not be saved. Please try again.</p>}
    </div>
  );
}
