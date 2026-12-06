/** The unnamed inventory platform. Name stays hidden until launch. */
export function ComingSoonCard() {
  return (
    <div className="relative overflow-hidden rounded-3xl bg-ink-950 p-8 text-white md:p-12">
      <div aria-hidden className="hero-grid absolute inset-0" />
      <div aria-hidden className="absolute -bottom-32 -right-20 h-80 w-80 rounded-full bg-azure-500/30 blur-3xl" />
      <div className="relative">
        <span className="inline-flex items-center gap-2 rounded-full border border-azure-300/40 bg-azure-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-azure-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-azure-300" />
          Coming soon
        </span>
        <h3 className="mt-6 max-w-xl text-3xl font-bold md:text-4xl">An inventory platform for warehouses and suppliers.</h3>
        <p className="mt-4 max-w-xl text-ink-300">
          One live view of stock across every warehouse and supplier: what’s in, what’s out, what’s on the way. Built on the same
          system that already runs Autobacs India.
        </p>
        <ul className="mt-8 grid max-w-xl gap-3 text-sm text-ink-200 sm:grid-cols-2">
          {['Live stock across locations', 'Supplier and warehouse in one place', 'Inward, dispatch and transfers', 'Built for Indian logistics'].map(
            (item) => (
              <li key={item} className="flex items-center gap-2">
                <span aria-hidden className="text-azure-300">
                  ✓
                </span>
                {item}
              </li>
            ),
          )}
        </ul>
        <p className="mt-8 text-sm text-ink-400">Name and launch date coming soon.</p>
      </div>
    </div>
  );
}
