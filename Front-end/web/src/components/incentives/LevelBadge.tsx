/**
 * A Roav Points level as a small pill. Levels and their points are the admin's (Roav Points
 * rules); a level this list does not know still shows, in grey.
 */
const TONE: Record<string, string> = {
  Crank: 'bg-stone-100 text-stone-800 ring-stone-300',
  Ignition: 'bg-amber-50 text-amber-900 ring-amber-300',
  Torque: 'bg-sky-50 text-sky-900 ring-sky-300',
  Turbo: 'bg-violet-50 text-violet-900 ring-violet-300',
  Nitro: 'bg-rose-50 text-rose-900 ring-rose-300',
  Apex: 'bg-gray-900 text-amber-300 ring-gray-900',
};

export default function LevelBadge({ level }: { level: string }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${TONE[level] ?? 'bg-gray-100 text-gray-800 ring-gray-300'}`}>
      {level}
    </span>
  );
}
