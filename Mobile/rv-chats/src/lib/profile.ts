/**
 * Small rules for the Edit profile screen. Pure — tests/profile.test.ts.
 * The server checks the same limits (utils/profileUpdate.js, chat.validator.js);
 * these only let the screen say so before sending.
 */
export const NAME_MAX = 80;
export const STATUS_MAX = 80; // the server's limit (chatService STATUS_MAX_LENGTH)

export type ClearAfter = 'never' | 'hour' | 'today' | 'week';

export const CLEAR_AFTER: { value: ClearAfter; label: string }[] = [
  { value: 'never', label: "Don't clear" },
  { value: 'hour', label: '1 hour' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
];

/** When a status set now should clear itself (ISO), or null to keep it. "Today" = local midnight; "This week" = 7 days. */
export function statusUntil(choice: ClearAfter, now: Date = new Date()): string | null {
  switch (choice) {
    case 'hour':
      return new Date(now.getTime() + 60 * 60_000).toISOString();
    case 'today': {
      const end = new Date(now);
      end.setHours(23, 59, 59, 0);
      return end.toISOString();
    }
    case 'week':
      return new Date(now.getTime() + 7 * 24 * 60 * 60_000).toISOString();
    default:
      return null;
  }
}

/** Collapse spaces like the server does; '' means "not valid". */
export function cleanName(raw: string): { name: string; error: string | null } {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { name, error: 'Please enter your name.' };
  if (name.length > NAME_MAX) return { name, error: `Your name can be at most ${NAME_MAX} characters.` };
  return { name, error: null };
}

/** Quick picks for "About", like WhatsApp's. */
export const STATUS_SUGGESTIONS = ['Available', 'In a meeting', 'At the store', 'On a call', 'On leave', 'Back tomorrow'];
