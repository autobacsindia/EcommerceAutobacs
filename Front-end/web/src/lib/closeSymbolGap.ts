/**
 * "₹\u00a099,999" → "₹99,999".
 *
 * Older iPhones (seen on iOS 17, Safari and Instagram) put a hidden no-break space
 * between the currency symbol and the number; our server and newer browsers do not.
 * The price in the page then differs from the one the phone computes, React throws
 * error #418 and redraws the whole page. Every formatted price goes through here so
 * all devices print the same text. Only the gap after ₹ or $ is touched.
 */
export function closeSymbolGap(text: string): string {
  return text.replace(/([₹$])[\u00a0\u202f ]+(?=\d)/g, '$1');
}
