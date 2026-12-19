/**
 * Brand colours for customer emails — one place, so every order email wears the
 * website's theme instead of hard-coding its own.
 *
 * The green is the storefront's brand accent (Front-end/web/src/app/globals.css
 * `--color-gold: #0a5c33`, "the brand green, from the logo"), the same colour the
 * welcome email and the payment/quotation PDFs already use.
 *
 * Contrast (WCAG 2.x, AA needs 4.5:1 for body text):
 *   white on green          8.1:1
 *   onGreenMuted on green   6.0:1
 *   green link on white     8.1:1
 */
export const EMAIL_BRAND = Object.freeze({
  green: '#0A5C33',
  /** Soft halo around the current step in a progress strip. */
  greenSoft: '#d7e8de',
  onGreen: '#FFFFFF',
  /** Secondary text inside the green header ("Order ID:"). */
  onGreenMuted: '#cfe3d8',
  link: '#0A5C33',
});

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/** The support address as a brand-green mailto link (escaped). */
export const supportLinkHtml = (email) =>
  `<a href="mailto:${esc(email)}" style="color:${EMAIL_BRAND.link};font-weight:600;text-decoration:none;">${esc(email)}</a>`;

export default EMAIL_BRAND;

/**
 * The name an order email greets: the FIRST name only ("Hi Rahul,", not
 * "Hi Rahul Thomas Menon,"), from the delivery address, then the account,
 * then "there". Pilot feedback 2026-12-19: the full name read as a mail-merge.
 */
export const greetingName = (order, user = null) => {
  const full = String(order?.shippingAddress?.fullName || user?.name || '').trim();
  return full.split(/\s+/)[0] || 'there';
};

/**
 * What the order is, in a few words: the product name when the order is one
 * product, otherwise "your items". Used in sentences like "we're getting your
 * ___ ready to ship", so it never includes "your" for a single product.
 */
export const orderItemPhrase = (order) => {
  const names = [...new Set((order?.items || []).map((i) => String(i?.name || '').trim()).filter(Boolean))];
  return names.length === 1 ? names[0] : '';
};
