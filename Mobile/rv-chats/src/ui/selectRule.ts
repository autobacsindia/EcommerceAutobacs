/**
 * When may a piece of text be selected (long-press → Copy)?
 *
 * Kept as plain logic so it can be tested without a phone. `selectable.tsx`
 * applies it to every <Text>.
 */
export type SelectInput = {
  /** What the screen asked for. An explicit true or false always wins. */
  asked?: boolean;
  /** The text sits inside something you tap: a button, a row, a card. */
  insideTap: boolean;
  /** The text itself does something when tapped or held. */
  hasOwnPress: boolean;
  /** Cut off after this many lines (list rows, headings). */
  numberOfLines?: number;
};

/**
 * Everything can be selected except:
 * - text you tap: holding it would start a selection AND fire the tap, and
 *   would fight the long-press menus;
 * - text cut short with "…": Android makes it scroll inside its own box. The
 *   full text is on the screen the row opens.
 *
 * Use `selectable={false}` for anything secret.
 */
export function canSelect({ asked, insideTap, hasOwnPress, numberOfLines }: SelectInput): boolean {
  if (asked !== undefined) return asked;
  return !insideTap && !hasOwnPress && !numberOfLines;
}

/** A Pressable with nothing to do (a card that only sometimes opens) is not a tap area. */
export function isTapArea(p: { disabled?: boolean | null; onPress?: unknown; onLongPress?: unknown; onPressIn?: unknown; onPressOut?: unknown }): boolean {
  return !p.disabled && !!(p.onPress || p.onLongPress || p.onPressIn || p.onPressOut);
}
