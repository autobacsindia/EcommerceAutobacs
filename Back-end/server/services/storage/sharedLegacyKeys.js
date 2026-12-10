/**
 * Keys written by the wp-content migration (scripts/migrate-wp-content-images.js).
 * One rehosted file can back many documents (every order line that showed the
 * same WooCommerce image), so no single document's delete may remove it.
 *
 * Kept in its own module so callers (routes/uploads.js) do not depend on a new
 * export of publicImageDeletes.js — many tests mock that module wholesale.
 */
export const SHARED_LEGACY_PREFIX = 'autobacs/wp-legacy/';

export const isSharedLegacyKey = (key) =>
  typeof key === 'string' && key.startsWith(SHARED_LEGACY_PREFIX);
