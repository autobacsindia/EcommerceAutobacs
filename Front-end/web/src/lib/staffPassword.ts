/**
 * A password for a company account. Random, with no look-alike characters,
 * since it is read out or typed from a note. The person keeps using it until
 * it is changed.
 */
export function generateTempPassword(length = 12): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  const core = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `${core}#7`;
}

/** Same rule the server enforces (config/staff.js). */
export const USERNAME_PATTERN = '[a-z0-9][a-z0-9._\\-]{1,28}[a-z0-9]';
