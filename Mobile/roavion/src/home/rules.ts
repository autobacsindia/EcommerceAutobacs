/**
 * Pure helpers for the Home screen (no React Native, so `npm test` runs them).
 */

/** "Up to 55% off on top upgrades" → the "55% off" part in lime (owner's mockup). */
export function splitAccent(title: string): [string, string, string] {
  const m = title.match(/\d+%\s*off/i);
  if (!m || m.index == null) return [title, '', ''];
  return [title.slice(0, m.index), m[0], title.slice(m.index + m[0].length)];
}


/** Category slug/name keyword → icon. First match wins; order = most specific first. */
const ICONS: [RegExp, string][] = [
  [/suspension|lift/, 'car-lifted-pickup'],
  [/wheel|tyre|tire|rim/, 'tire'],
  [/tail.?lamp/, 'car-parking-lights'],
  [/light|lamp|led/, 'car-light-high'],
  [/body.?kit|bumper/, 'car-sports'],
  [/brake/, 'disc'],
  [/audio|speaker|sound/, 'speaker'],
  [/recliner|seat/, 'seat-recline-extra'],
  [/interior/, 'car-seat'],
  [/exterior/, 'car-side'],
  [/perform|turbo|exhaust/, 'car-turbocharger'],
  [/fridge/, 'fridge-outline'],
  [/protect|guard/, 'shield-car'],
  [/roof|tent/, 'tent'],
  [/winch|recovery/, 'hook'],
  [/care|clean|wash/, 'car-wash'],
  [/accessor/, 'car-outline'],
];

export function iconForCategory(c: { slug: string; name: string }): string {
  const key = `${c.slug} ${c.name}`.toLowerCase();
  return ICONS.find(([re]) => re.test(key))?.[1] ?? 'car-wrench';
}


/**
 * The "Deliver to …" line on Home (owner's mockup, 2026-12-13): the default
 * saved address as "City, State – PIN", else the first one, else null (the
 * header then asks the shopper to add one). Display only.
 */
export function deliverLabel(addresses: { city?: string; state?: string; postalCode?: string; isDefault?: boolean }[] | null | undefined): string | null {
  const list = addresses ?? [];
  const a = list.find((x) => x.isDefault) ?? list[0];
  if (!a) return null;
  const place = [a.city, a.state].map((x) => (x ?? '').trim()).filter(Boolean).join(', ');
  const pin = (a.postalCode ?? '').trim();
  if (!place && !pin) return null;
  return place && pin ? `${place} – ${pin}` : place || pin;
}
