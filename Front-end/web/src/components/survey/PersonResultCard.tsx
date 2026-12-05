import Image from 'next/image';
import { Lock } from 'lucide-react';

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
    <span className="relative inline-block whitespace-nowrap text-[17px] leading-none tracking-[1px]" role="img" aria-label={value === null ? `${label}: no ratings yet` : `${label}: ${value.toFixed(1)} out of 5`}>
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

export default function PersonResultCard({ person, photo, accent, soft, min }: { person: ResultPerson; photo: string; accent: string; soft: string; min: number }) {
  const rows: { label: string; value: number | null }[] = [
    { label: 'Supportive when you needed help', value: person.supportive.average },
    { label: 'Reliable: follows through on commitments', value: person.reliable.average },
  ];
  return (
    <article
      className="rounded-[22px] p-2.5 shadow-[0_14px_34px_rgba(20,32,43,0.12)]"
      style={{ background: `linear-gradient(135deg, #ffe9a8, #fff7d6 25%, ${soft} 50%, #fff2c2 75%, #ffd97a)` }}
    >
      <div className="flex h-full flex-col rounded-[15px] border bg-white p-3.5" style={{ borderColor: `${accent}26`, background: `linear-gradient(180deg, ${soft}55, #fff 40%)` }}>
        <h3 className="font-display text-2xl font-extrabold tracking-tight text-gray-900">{person.name}</h3>
        <div className="mt-2.5 rounded-xl p-[5px]" style={{ background: 'linear-gradient(135deg, #d4af37, #fff5c4 40%, #c9a227 60%, #fff1b0)' }}>
          <div className="relative h-52 overflow-hidden rounded-lg" style={{ background: `radial-gradient(circle at 50% 35%, #fff, ${soft})` }}>
            <Image src={photo} alt={person.name} fill sizes="(min-width:1280px) 280px, (min-width:640px) 45vw, 90vw" className="object-contain" />
          </div>
        </div>
        <div className="mx-auto mt-2 rounded px-3 py-0.5 text-[11px] italic text-gray-500" style={{ background: 'linear-gradient(90deg, #fff3c4, #ffe28a, #fff3c4)' }}>
          Year-End 2026
        </div>
        <div className="mt-2">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center justify-between gap-2 border-b border-gray-100 py-2.5">
              <span className="text-[13.5px] font-semibold leading-tight text-gray-800">{r.label}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Stars value={r.value} label={r.label} />
                <span className="w-7 text-right font-display text-[15px] font-extrabold" style={{ color: accent }}>{fmt(r.value)}</span>
              </span>
            </div>
          ))}
        </div>
        <CardQuotes title={`Best thing about ${person.name}`} items={person.best} min={min} />
        <CardQuotes title={`${person.name} could do better`} items={person.better} min={min} />
      </div>
    </article>
  );
}

