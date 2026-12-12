/**
 * URL slug for an installer page (/installers/<slug>). Kept dependency-free so
 * scripts can import it without pulling in the cache / Redis clients.
 */
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 140)
    .replace(/-+$/g, '');
}

export default slugify;
