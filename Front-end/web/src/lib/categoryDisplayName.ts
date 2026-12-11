/**
 * Some categories are stored in lower case ("steering trim"), which put a
 * lower-case heading on the page. Capitalise the first letter only, so names
 * like "LED lights" keep their own capitals.
 */
export function displayName(name?: string | null): string {
  const n = (name ?? '').trim();
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : '';
}
