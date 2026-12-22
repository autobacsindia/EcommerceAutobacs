/**
 * The look of a live count: a soft pill with a pulsing green dot. Colours are theme
 * tokens, so dark mode follows. The pulse is transform/opacity only and stops for
 * people who ask for reduced motion. Plain text on purpose — not a live region, so a
 * screen reader reads it when reached and is never interrupted by a changing number.
 */
export default function LivePill({ children, className = '', upright = false, testId }: {
  children: React.ReactNode;
  /** Size, shadow and position. */
  className?: string;
  /** A tab on the left screen edge, read bottom to top. Its padding is pt/pb, not py:
   *  py is padding-block, which is left/right once the text runs upright. */
  upright?: boolean;
  testId: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`pointer-events-none inline-flex items-center gap-2 whitespace-nowrap border border-hairline bg-white font-medium text-ink ${upright ? 'rotate-180 rounded-l-lg pt-3 pb-3 [writing-mode:vertical-rl]' : 'rounded-full pl-2.5 pr-3'} ${className}`}
    >
      <span aria-hidden="true" className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full rounded-full bg-[#1fa866] opacity-60 motion-safe:animate-ping" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-[#1fa866]" />
      </span>
      <span>{children}</span>
    </span>
  );
}

/** "1 person" / "12 people". */
export const people = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'person' : 'people'}`;
