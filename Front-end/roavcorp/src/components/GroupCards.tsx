import { GROUP } from '@/content/site';

/** Roavion, Roavcorp and Autobacs India: who does what. Roavcorp's own card is highlighted. */
export function GroupCards() {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {GROUP.map((g) => {
        const self = g.url === null;
        return (
          <div
            key={g.name}
            className={`rounded-2xl p-7 ${self ? 'bg-ink-950 text-white' : 'border border-ink-100 bg-white shadow-card'}`}
          >
            <p className={`text-xs font-semibold uppercase tracking-[0.16em] ${self ? 'text-azure-300' : 'text-azure-600'}`}>{g.role}</p>
            <h3 className="mt-2 text-xl font-bold">{g.name}</h3>
            <p className={`mt-2 text-sm ${self ? 'text-ink-300' : 'text-ink-600'}`}>{g.line}</p>
            {g.url ? (
              <a href={g.url} className="mt-4 inline-block text-sm font-semibold text-azure-600 hover:underline">
                {g.url.replace(/^https:\/\/(www\.)?/, '')} →
              </a>
            ) : (
              <p className="mt-4 text-sm font-semibold text-azure-300">You are here</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
