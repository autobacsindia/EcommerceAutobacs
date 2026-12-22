import Image from 'next/image';
import Link from 'next/link';

/**
 * The RoavCorp logo (artwork: brand/roavcorp-logo-original.png, files built by
 * scripts/make-logo-assets.py). `dark` = the logo sits on a dark background, so the
 * letters stay white; otherwise they turn ink-black for the white header.
 * Fixed width/height reserve the space, so the header never jumps while it loads.
 */
const LOGO = { width: 276, height: 96 }; // 2x files, shown at 40px tall

export function Logo({ dark = false, priority = false }: { dark?: boolean; priority?: boolean }) {
  const height = 40;
  const width = Math.round((LOGO.width * height) / LOGO.height);
  return (
    <Link href="/" aria-label="RoavCorp home" className="inline-flex shrink-0 items-center">
      <Image
        src={dark ? '/logo-on-dark.png' : '/logo-on-light.png'}
        alt="RoavCorp"
        width={width}
        height={height}
        priority={priority}
        style={{ width, height }}
      />
    </Link>
  );
}
