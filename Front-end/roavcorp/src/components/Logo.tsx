import Link from 'next/link';

/** Text wordmark until a designed Roavcorp logo exists. */
export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <Link href="/" aria-label="Roavcorp home" className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-azure-400 to-azure-700 font-display text-sm font-bold text-white"
      >
        R
      </span>
      <span className={`font-display text-lg font-bold tracking-[0.14em] ${dark ? 'text-white' : 'text-ink-950'}`}>
        ROAV<span className="text-azure-500">CORP</span>
      </span>
    </Link>
  );
}
