import { MotionGlobalConfig } from 'framer-motion';

/**
 * framer-motion 15 plays opacity/transform animations with `new Animation(new
 * KeyframeEffect(…))`, but it only checks that `element.animate` exists. A browser that
 * has one without the other (an old Android WebView, some automated browsers) threw
 * "KeyframeEffect is not defined" on every animation, so whatever fades in, such as the
 * product grid (components/ui/Reveal), could stay invisible.
 *
 * There, animations are skipped: everything goes straight to its final, visible state.
 * Every other browser is untouched.
 */
export function canPlayAnimations(win: Window & typeof globalThis = window): boolean {
  return typeof win.KeyframeEffect === 'function' && typeof win.Animation === 'function';
}

export function skipAnimationsIfUnsupported(win: (Window & typeof globalThis) | undefined = typeof window !== 'undefined' ? window : undefined): void {
  if (win && !canPlayAnimations(win)) MotionGlobalConfig.skipAnimations = true;
}

// On load: the layout imports this, so it runs before any component on the page animates.
skipAnimationsIfUnsupported();
