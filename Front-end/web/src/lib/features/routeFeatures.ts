/**
 * Which feature switch owns which page, per app. A page whose switch is off drops out
 * of the menu and, if opened directly, shows "temporarily unavailable".
 *
 * Keys must match Back-end/server/config/featureFlags.js. A prefix matches the page
 * itself and everything under it (/team/roav-points covers /team/roav-points/all).
 */
export const TEAM_PANEL_ROUTES: ReadonlyArray<readonly [prefix: string, key: string, name: string]> = [
  ['/team/sprocket', 'sprocket', 'Sprocket'],
  ['/team/lessons', 'lessons', 'Lessons'],
  ['/team/training', 'lessons', 'Training'],
  ['/team/roav-points', 'roav-points', 'Roav points'],
  ['/team/sales-playbook', 'sales-playbook', 'The sales playbook'],
  ['/team/whatsapp-chats', 'whatsapp-chats', 'WhatsApp chats'],
  ['/team/calendar', 'calendar', 'The sales calendar'],
  ['/team/company-calendar', 'company-calendar', 'The company calendar'],
  ['/team/google-reviews', 'google-reviews', 'Google reviews'],
];

export const STOREFRONT_ROUTES: ReadonlyArray<readonly [prefix: string, key: string, name: string]> = [
  ['/installers', 'installer-finder', 'The installer finder'],
  ['/consultation', 'consultation', 'Consultation booking'],
  ['/blog', 'blog', 'The blog'],
  ['/wishlist', 'wishlist', 'The wishlist'],
];

type Routes = ReadonlyArray<readonly [string, string, string]>;

const matches = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** The switch that owns this path, or null. */
export function routeFeature(routes: Routes, path: string): { key: string; name: string } | null {
  for (const [prefix, key, name] of routes) if (matches(path, prefix)) return { key, name };
  return null;
}

/** Is this path switched off? Unknown flags (not loaded / server down) count as on. */
export function isRouteOff(routes: Routes, path: string, flags: Record<string, boolean> | undefined): boolean {
  const owner = routeFeature(routes, path);
  return !!owner && flags?.[owner.key] === false;
}
