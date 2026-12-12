/**
 * Customer-facing support contact — the ONE place the website's phone number
 * lives. Header, footer, floating buttons, Contact/About/Help/policy pages,
 * Rexa's "talk to our team", supplier enquiries and the JSON-LD `telephone`
 * all read it, so changing the number is this one edit.
 *
 * +91 98954 13505 is the round-robin line: every customer call or WhatsApp is
 * shared across the sales/support team. tests/contactNumberGuard.test.ts fails
 * if a retired number reappears anywhere in src/.
 */
const SUPPORT_PHONE_DIGITS = '9895413505';
export const SUPPORT_PHONE_DISPLAY = '+91 98954 13505';
export const SUPPORT_PHONE_TEL = `+91${SUPPORT_PHONE_DIGITS}`;
/** Same address the Terms page and invoices publish. */
export const SUPPORT_EMAIL = 'support@autobacsindia.com';
const SUPPORT_WHATSAPP_NUMBER = `91${SUPPORT_PHONE_DIGITS}`;

/** WhatsApp click-to-chat link with an optional pre-filled message. */
export function whatsappLink(message?: string): string {
  const base = `https://wa.me/${SUPPORT_WHATSAPP_NUMBER}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}
