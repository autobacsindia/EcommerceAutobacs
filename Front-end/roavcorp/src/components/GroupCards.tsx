import { GROUP, PARENT } from '@/content/site';

/** Roavion (the parent) above its three companies. Roavcorp's own card is highlighted. */
export function GroupCards() {
  return (
    <div>
      <div className="flex flex-col gap-3 rounded-2xl border border-ink-100 bg-white p-7 shadow-card md:flex-row md:items-center md:justify-between md:gap-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-azure-600">{PARENT.role}</p>
          <h3 className="mt-2 text-xl font-bold">{PARENT.name}</h3>
          <p className="mt-2 max-w-2xl text-sm text-ink-600">{PARENT.line}</p>
        </div>
        <a href={PARENT.url} className="shrink-0 text-sm font-semibold text-azure-600 hover:underline">
          {PARENT.url.replace(/^https:\/\//, '')} →
        </a>
      </div>
      <p className="my-4 text-center text-xs font-semibold uppercase tracking-[0.16em] text-ink-500">Its three companies</p>
      <div className="grid gap-5 md:grid-cols-3">
        {GROUP.map((g) => (
          <div
            key={g.name}
            className={`flex flex-col rounded-2xl p-7 ${g.self ? 'bg-ink-950 text-white' : 'border border-ink-100 bg-white shadow-card'}`}
          >
            <p className={`text-xs font-semibold uppercase tracking-[0.16em] ${g.self ? 'text-azure-300' : 'text-azure-600'}`}>{g.role}</p>
            <h3 className="mt-2 text-xl font-bold">{g.name}</h3>
            <p className={`mt-2 flex-1 text-sm ${g.self ? 'text-ink-300' : 'text-ink-600'}`}>{g.line}</p>
            {g.self ? (
              <p className="mt-4 text-sm font-semibold text-azure-300">You are here</p>
            ) : g.url ? (
              <a href={g.url} className="mt-4 inline-block text-sm font-semibold text-azure-600 hover:underline">
                {g.url.replace(/^https:\/\/(www\.)?/, '')} →
              </a>
            ) : (
              <p className="mt-4 text-sm text-ink-500">Sold through Autobacs India</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
