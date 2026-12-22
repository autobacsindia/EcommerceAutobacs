/**
 * Plain-text fields imported from WooCommerce (e.g. `shortDescription`) can hold HTML
 * entities. React escapes text itself, so a stored "&amp;" is shown to the shopper as
 * the literal characters "&amp;". Decode the common ones before rendering.
 *
 * The result is TEXT: render it as a React child or a meta value, never as HTML.
 */
export function decodeTextEntities(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    // Last, so "&amp;lt;" becomes "&lt;" and is not decoded twice.
    .replace(/&amp;/g, '&');
}
