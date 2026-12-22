import { forwardRef } from 'react';
import s from './gift.module.css';

/*
  The gift card. It fills in while the visitor types: their letters, then the end of
  their phone number. The last three digits sit in odometer drums that spin while the
  server makes the coupon and roll to a stop on the real numbers.

  Literal colours and plain HTML on purpose: html-to-image turns it into the PNG people
  save. `ph-no-capture` / data-private keep the name and code out of session recordings.
*/
const DRUM = Array.from({ length: 30 }, (_, i) => i % 10);
export type DrumState = 'blank' | 'spinning' | 'rolling' | 'still';

function Drum({ digit, state, index }: { digit: string; state: DrumState; index: number }) {
  if (state === 'blank' || state === 'still') return <span className={s.drum}>{state === 'still' ? digit : <i className={s.dot} />}</span>;
  const rolling = state === 'rolling';
  return (
    <span className={s.drum}>
      <span
        className={`${s.strip} ${rolling ? s.rolling : s.spinning}`}
        style={rolling ? ({ '--stop': 20 + Number(digit), animationDuration: `${1100 + index * 450}ms` } as React.CSSProperties) : undefined}
      >
        {DRUM.map((n, i) => <span key={i}>{n}</span>)}
      </span>
    </span>
  );
}

type Props = {
  letters: string; digits: string; last: string; drums: DrumState;
  name: string; validTill: string; minOrder: string; expired?: boolean;
};

const GiftCard = forwardRef<HTMLDivElement, Props>(function GiftCard(p, ref) {
  const code = p.drums === 'still' ? `${p.letters}${p.digits}${p.last}` : '';
  return (
    <div ref={ref} data-testid="gift-card" data-private className={`${s.card} ph-no-capture ${p.expired ? s.expired : ''}`}>
      <span aria-hidden className={s.ribbon} />
      {p.drums === 'rolling' && <span aria-hidden className={s.sheen} />}
      <div className={s.cardTop}>
        {/* eslint-disable-next-line @next/next/no-img-element -- html-to-image needs a plain same-origin <img> */}
        <img src="/images/autobacs-logo-v2-white.png" alt="Autobacs India" className={s.logo} />
        <span className={s.kind}>Gift card</span>
      </div>
      <div className={s.code}>
        {code && <span className={s.srOnly}>Coupon code {code}</span>}
        <span aria-hidden className={s.codeRow}>
          {[0, 1, 2, 3].map((i) => <span key={i} className={s.slot}>{p.letters[i] ?? <i className={s.dot} />}</span>)}
          {[0, 1].map((i) => <span key={`d${i}`} className={s.slot}>{p.digits[i] ?? <i className={s.dot} />}</span>)}
          <span className={s.drums}>
            {[0, 1, 2].map((i) => <Drum key={i} index={i} digit={p.last[i] ?? '0'} state={p.drums} />)}
          </span>
        </span>
      </div>
      <div className={s.cardFoot}>
        <span><small>Made for</small><b>{p.name || 'You'}</b></span>
        <span className={s.footRight}><small>{p.validTill ? (p.expired ? 'Expired' : 'Valid until') : 'For orders of'}</small><b>{p.validTill || `${p.minOrder} or more`}</b></span>
      </div>
    </div>
  );
});

export default GiftCard;
