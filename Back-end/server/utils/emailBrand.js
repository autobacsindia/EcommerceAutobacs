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
