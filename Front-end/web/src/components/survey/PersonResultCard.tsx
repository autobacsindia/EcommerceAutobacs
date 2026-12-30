'use client';

import Image from 'next/image';
import { motion, useReducedMotion } from 'framer-motion';
import { Lock, Sparkles } from 'lucide-react';

/** One person's results as a trading card: photo, average stars per question, written answers. No vote counts, no ranking. */

export type ResultPerson = {
  name: string;
  supportive: { average: number | null };
  reliable: { average: number | null };
  best: string[] | null;
  better: string[] | null;
};

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(1));

/** Average shown as five stars, the last one partly filled (e.g. 4.4 → 4 and 40%). */
function Stars({ value, label }: { value: number | null; label: string }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / 5) * 100));
  return (
    <span className="relative inline-block whitespace-nowrap text-[22px] leading-none tracking-[2px]" role="img" aria-label={value === null ? `${label}: no ratings yet` : `${label}: ${value.toFixed(1)} out of 5`}>
      <span className="text-gray-200">★★★★★</span>
      <span className="absolute inset-y-0 left-0 overflow-hidden text-amber-400" style={{ width: `${pct}%` }}>★★★★★</span>
    </span>
  );
}

function CardQuotes({ title, items, min }: { title: string; items: string[] | null; min: number }) {
  return (
    <div className="mt-3">
      <div className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{title}</div>
      {items === null ? (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-gray-500">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" /> Shown once at least {min} people have answered.
        </p>
      ) : items.length === 0 ? (
        <p className="mt-1 text-xs text-gray-500">Nothing written yet.</p>
      ) : (
        <ul className="mt-1 space-y-1.5">
          {items.map((t, i) => (
            <li key={i} className="whitespace-pre-wrap rounded-lg bg-gray-50 px-2.5 py-1.5 text-[13px] leading-snug text-gray-800">
              “{t}”
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PersonResultCard({
  person, photo, role, accent, soft, min, number,
}: { person: ResultPerson; photo: string; role: string; accent: string; soft: string; min: number; number?: number }) {
  const reduce = useReducedMotion();
  const rows: { label: string; value: number | null }[] = [
    { label: 'Supportive when you needed help', value: person.supportive.average },
    { label: 'Reliable: follows through on commitments', value: person.reliable.average },
  ];
  return (
    <motion.article
      whileHover={reduce ? undefined : { y: -6, rotate: -0.4 }}
      transition={{ type: 'spring', stiffness: 260, damping: 20 }}
      className="pn-paper group relative rounded-[24px] p-2.5 shadow-[0_14px_34px_rgba(20,32,43,0.12)] transition-shadow hover:shadow-[0_22px_48px_rgba(20,32,43,0.2)]"
      style={{ background: `linear-gradient(135deg, #ffe9a8, #fff7d6 22%, ${soft} 45%, #fff2c2 70%, #ffd97a)` }}
    >
      <div
        className="relative flex h-full flex-col overflow-hidden rounded-[16px] border p-4"
        style={{ borderColor: `${accent}30`, background: `linear-gradient(180deg, ${soft}66, #fff 38%)` }}
      >
        {/* Name + a little emblem in the person's colour, like a card's type badge. */}
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-[26px] font-extrabold leading-none tracking-tight" style={{ color: '#14202b' }}>
            {person.name}
          </h3>
          <span
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white shadow-md ring-2 ring-white"
            style={{ background: `radial-gradient(circle at 30% 30%, ${soft}, ${accent} 70%)` }}
            aria-hidden
          >
            <Sparkles className="h-4 w-4" />
          </span>
        </div>

        {/* Photo in a gold frame, with a slow holographic shine passing over it. */}
        <div className="relative mt-3 rounded-xl p-[5px] shadow-sm" style={{ background: 'linear-gradient(135deg, #d4af37, #fff5c4 40%, #c9a227 60%, #fff1b0)' }}>
          <div className="relative h-56 overflow-hidden rounded-lg" style={{ background: `radial-gradient(circle at 50% 32%, #fff, ${soft} 75%)` }}>
            <Image
              src={photo}
              alt={person.name}
              fill
              sizes="(min-width:1280px) 300px, (min-width:640px) 45vw, 90vw"
              className="object-contain p-1 transition-transform duration-500 group-hover:scale-[1.04]"
            />
            {!reduce && (
              <motion.div
                aria-hidden
                data-capture="skip"
                className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12"
                style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent)' }}
                initial={{ x: '-150%' }}
                animate={{ x: '400%' }}
                transition={{ duration: 2.2, repeat: Infinity, repeatDelay: 4.5, ease: 'easeInOut' }}
              />
            )}
          </div>
        </div>

        {/* Job title ribbon. */}
        <div className="relative z-10 -mt-3.5 flex justify-center">
          <span
            className="rounded-full px-4 py-1.5 font-display text-[11.5px] font-extrabold uppercase tracking-[0.12em] text-white shadow-[0_6px_14px_rgba(0,0,0,0.18)] ring-2 ring-white"
            style={{ background: `linear-gradient(135deg, ${accent}, ${accent}cc)` }}
          >
            {role}
          </span>
        </div>

        {/* One row per question: label on top, stars and the average below. */}
        <div className="mt-3 space-y-2">
          {rows.map((r) => (
            <div key={r.label} className="rounded-xl border border-white bg-white/80 px-3 py-2.5 shadow-[0_1px_3px_rgba(20,32,43,0.06)]">
              <div className="text-[13px] font-semibold leading-snug text-gray-700">{r.label}</div>
              <div className="mt-1 flex items-center justify-between">
                <Stars value={r.value} label={r.label} />
                <span className="font-display text-[20px] font-extrabold leading-none" style={{ color: accent }}>
                  {fmt(r.value)}
                </span>
              </div>
            </div>
          ))}
        </div>

        <CardQuotes title={`Best thing about ${person.name}`} items={person.best} min={min} />
        <CardQuotes title={`${person.name} could do better`} items={person.better} min={min} />

        <div className="mt-auto flex items-center justify-between pt-4 text-[10.5px] font-medium text-gray-400">
          <span>Roavion · Year-End 2026</span>
          {number !== undefined && <span>No. {String(number).padStart(2, '0')}</span>}
        </div>
      </div>
    </motion.article>
  );
}
