'use client';

import { useEffect, useState, type ComponentType } from 'react';

type CardProps = { onReveal: () => void };

/**
 * Loads the scratch card chunk on demand. Until it arrives (and if it never
 * does) this shows a plain card with the same "reveal" and "skip" buttons, so
 * the Apply button is always one tap away — decoration can never block the offer.
 */
export default function ScratchCardSlot({ onReveal }: CardProps) {
  const [Card, setCard] = useState<ComponentType<CardProps> | null>(null);

  useEffect(() => {
    let live = true;
    import('./ScratchCard')
      .then((m) => { if (live) setCard(() => m.default); })
      .catch(() => { /* keep the plain fallback below */ });
    return () => { live = false; };
  }, []);

  if (Card) return <Card onReveal={onReveal} />;
  return (
    <div className="mt-2 rounded-xl p-1.5 bg-gradient-to-br from-[#0b6b3a] to-[#c8102e]" data-testid="xmas-scratch-fallback">
      <div className="h-[92px] rounded-lg bg-[#eef4fb] flex items-center justify-center text-sm font-extrabold text-[#4c6688]">
        ❄ Your Christmas gift is waiting ❄
      </div>
      <div className="flex items-center justify-between gap-2 px-1 pt-1.5">
        <button type="button" onClick={onReveal} className="whitespace-nowrap rounded-full bg-[#fff] text-[#c8102e] font-extrabold text-[13px] px-3.5 py-1.5 border-2 border-[#f4c752]">
          Tap to reveal
        </button>
        <button type="button" onClick={onReveal} className="whitespace-nowrap text-[#fff] text-xs font-semibold underline px-1 py-1.5">
          Skip, just apply
        </button>
      </div>
    </div>
  );
}
