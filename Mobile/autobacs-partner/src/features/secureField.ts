/**
 * The "show password" eye on a hidden field. Kept as plain logic so it can be
 * tested without rendering: what the box hides, which icon it shows, and what
 * a screen reader says.
 */
export type SecureToggle = {
  /** Whether the text is masked right now. */
  masked: boolean;
  icon: 'eye-outline' | 'eye-off-outline';
  accessibilityLabel: string;
};

/**
 * `secure` is the screen asking for a hidden field; `shown` is the user's
 * current choice. Returns null for an ordinary field, which gets no eye.
 */
export function secureToggle(secure: boolean | undefined, shown: boolean, label: string): SecureToggle | null {
  if (!secure) return null;
  const what = label.trim().toLowerCase() || 'text';
  return shown
    ? { masked: false, icon: 'eye-off-outline', accessibilityLabel: `Hide ${what}` }
    : { masked: true, icon: 'eye-outline', accessibilityLabel: `Show ${what}` };
}
