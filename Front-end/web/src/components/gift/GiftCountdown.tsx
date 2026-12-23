'use client';

import { useEffect, useState } from 'react';
import { AlarmClock } from 'lucide-react';
import { countdownParts } from '@/components/festival/FestivalCountdown';
import { formatDateIST, formatTimeIST } from '@/lib/datetime';
import s from './gift.module.css';

const UNITS = [['d', 'Days'], ['h', 'Hours'], ['m', 'Min'], ['s', 'Sec']] as const;

/**
 * Days / hours / min / sec boxes, like the home page's. Dashes in the server HTML (the
 * server cannot know the visitor's clock), filled after mount in boxes of a fixed size.
 */
export default function GiftCountdown({ endsAt, label }: { endsAt: string; label: string }) {
  const end = Date.parse(endsAt);
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    if (Number.isNaN(end)) return;
    const tick = () => setLeft(end - Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [end]);

  if (Number.isNaN(end)) return null;
  const parts = left === null ? null : countdownParts(left);
  return (
    <div className={s.count} role="timer" aria-live="off" aria-label={`${label} ${formatTimeIST(endsAt)}, ${formatDateIST(endsAt)}`}>
      <p className={s.countLabel} aria-hidden><AlarmClock className="h-4 w-4" />{label}</p>
      <div className={s.countBoxes} aria-hidden>
        {UNITS.map(([k, name]) => (
          <span key={k} className={s.countBox}>
            <b>{parts ? String(parts[k]).padStart(2, '0') : '--'}</b>
            <small>{name}</small>
          </span>
        ))}
      </div>
    </div>
  );
}
