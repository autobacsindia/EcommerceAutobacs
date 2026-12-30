import { MARKETPLACE, PRODUCTS } from '@/content/site';

/** Our marketplace, in development. Its name stays hidden until launch. */
export function ComingSoonCard() {
  return (
    <div className="relative overflow-hidden rounded-3xl bg-ink-950 p-8 text-white md:p-12">
      <div aria-hidden className="hero-grid absolute inset-0" />
      <div aria-hidden className="absolute -bottom-32 -right-20 h-80 w-80 rounded-full bg-azure-500/30 blur-3xl" />
      <div className="relative">
        <span className="inline-flex items-center gap-2 rounded-full border border-azure-300/40 bg-azure-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-azure-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-azure-300" />
          In development
        </span>
        <h3 className="mt-6 max-w-2xl text-3xl font-bold md:text-4xl">{MARKETPLACE.title}</h3>
        <p className="mt-4 max-w-2xl text-ink-300">{MARKETPLACE.intro}</p>
        <ul className="mt-8 grid gap-5 sm:grid-cols-2">
          {MARKETPLACE.points.map((p) => (
            <li key={p.title} className="flex gap-3">
              <span aria-hidden className="text-azure-300">
                ✓
              </span>
              <span>
                <span className="block font-semibold text-white">{p.title}</span>
                <span className="mt-1 block text-sm text-ink-300">{p.line}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-sm text-ink-400">Name and launch date to be announced.</p>
      </div>
    </div>
  );
}

/** Sprocket AI, Rexa AI and the CRM: products already running at Autobacs India. */
export function ProductCards() {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {PRODUCTS.map((p) => (
        <div key={p.name} className="flex flex-col rounded-2xl border border-ink-100 bg-white p-7 shadow-card">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-azure-600">{p.kind}</p>
          <h3 className="mt-2 text-2xl font-bold">{p.name}</h3>
          <p className="mt-2 flex-1 text-sm text-ink-600">{p.line}</p>
          <p className="mt-4 text-xs text-ink-500">Live at Autobacs India</p>
        </div>
      ))}
    </div>
  );
}
