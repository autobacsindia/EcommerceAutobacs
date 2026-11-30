/** Digits only; a 10-digit Indian number gets the 91 prefix: "+91 98765 43210" → "919876543210". No imports (node --test). */
export function waDigits(raw: string): string {
  const d = raw.replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
}
