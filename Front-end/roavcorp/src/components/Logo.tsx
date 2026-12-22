import Image from 'next/image';
import Link from 'next/link';

/**
 * The RoavCorp logo: the CR monogram (artwork: brand/roavcorp-icon-original.png,
 * files built by scripts/make-logo-assets.py) beside the "ROAV CORP" name.
 * `dark` = it sits on a dark background, so the C stays white; on the white header
 * the C turns ink-black. Fixed size, so the header never jumps while it loads.
 */
const MARK = { width: 82, height: 96 }; // 2x file, shown 36px tall

export function Logo({ dark = false, priority = false }: { dark?: boolean; priority?: boolean }) {
  const height = 36;
  const width = Math.round((MARK.width * height) / MARK.height);
  return (
    <Link href="/" aria-label="RoavCorp home" className="inline-flex shrink-0 items-center gap-2.5">
      <Image
        src={dark ? '/mark-on-dark.png' : '/mark-on-light.png'}
        alt=""
        width={width}
        height={height}
        priority={priority}
        style={{ width, height }}
      />
      <span className={`font-display text-[15px] font-semibold tracking-[0.22em] ${dark ? 'text-white' : 'text-ink-950'}`}>
        ROAV <span className="text-azure-500">CORP</span>
      </span>
    </Link>
  );
}
