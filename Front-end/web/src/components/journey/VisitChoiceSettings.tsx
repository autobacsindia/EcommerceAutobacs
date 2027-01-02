'use client';

import { useFeature } from '@/lib/features/useFeature';
import { setVisitChoice, useVisitChoice } from '@/lib/journey/choice';

/** On the privacy page: what we save about visits, and a way to change the answer. */
export default function VisitChoiceSettings() {
  const on = useFeature('storefront', 'customer-behaviour', false);
  const choice = useVisitChoice();
  if (!on) return null;
  const button = (active: boolean) =>
    `h-11 rounded-md border px-4 text-sm font-semibold ${active ? 'border-[#0a5c33] bg-[#0a5c33] text-[#fff]' : 'border-hairline bg-white text-ink hover:border-ink/40'}`;
  return (
    <div className="mt-4 space-y-3 font-display leading-relaxed text-ink/70" data-testid="visit-choice-settings">
      <h3 className="font-semibold text-ink">Remembering your visit</h3>
      <p>
        We count how the shop is used: which pages are opened, in what order and for how long, searches, products, the
        cart and the steps of checkout. We never
        record passwords, card or bank details, or what you type in forms.
      </p>
      <p>
        <strong className="text-ink">If you accept</strong>, we save a random number in your browser so we can tell
        that visits are from the same person, and when you log in we link them to your account. Our team may use this
        to help you finish an order. We delete each visit after 90 days. A tool called PostHog also receives how you
        use the site.
      </p>
      <p>
        <strong className="text-ink">If you say No thanks</strong>, we only count the visit without knowing whose it
        is. For this we save nothing in your browser except your answer, and PostHog is not started.
      </p>
      <p>
        This choice does not change Google Analytics, Google Ads, Facebook (Meta) or Microsoft Clarity, which this
        website also uses. You can block those in your browser settings.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Remember my visits">
        <button type="button" aria-pressed={choice === 'yes'} onClick={() => setVisitChoice('yes')} className={button(choice === 'yes')}>Accept</button>
        <button type="button" aria-pressed={choice === 'no'} onClick={() => setVisitChoice('no')} className={button(choice === 'no')}>No thanks</button>
      </div>
      {choice === 'no' && <p role="status" className="text-sm">Saved. We do not remember your visits.</p>}
      {choice === 'yes' && <p role="status" className="text-sm">Saved. We remember your visits for up to 90 days.</p>}
    </div>
  );
}
