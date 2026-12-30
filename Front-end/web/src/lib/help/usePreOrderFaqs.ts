'use client';

import { useEffect, useState } from 'react';
import { useFeature } from '@/lib/features/useFeature';
import { PREORDER_FLAG } from '@/lib/preorder/preOrderSwitch';
import type { Faq } from './faq';

const NONE: Faq[] = [];

/** The pre-order questions, or none while pre-orders are off. Downloaded only when they are on. */
export function usePreOrderFaqs(): Faq[] {
  const on = useFeature('storefront', PREORDER_FLAG, false);
  const [faqs, setFaqs] = useState<Faq[]>(NONE);
  useEffect(() => {
    if (!on) return;
    let live = true;
    import('./preOrderFaqs')
      .then((m) => { if (live) setFaqs(m.PREORDER_FAQ_GROUP.faqs); })
      .catch(() => { /* the bot simply answers without them */ });
    return () => { live = false; };
  }, [on]);
  return on ? faqs : NONE;
}
