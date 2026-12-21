/** Hold the microphone to talk (WhatsApp): what the finger's move means. Pure — tests/chatExtras.test.ts. */
export const CANCEL_AT = 110;
export const LOCK_AT = 80;

/** Left far enough throws it away; up far enough locks it (hands free); otherwise keep holding. */
export function holdMove(dx: number, dy: number): 'cancel' | 'lock' | 'hold' {
  'worklet';
  if (dx <= -CANCEL_AT && -dx >= -dy) return 'cancel';
  if (dy <= -LOCK_AT) return 'lock';
  return 'hold';
}
