/** Rupees as HR types them → whole paise, exactly (no decimal arithmetic). Null when it is not a clean amount. */
export function rupeesToPaise(typed: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(typed.replace(/[,\s₹]/g, ''));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}
/** Paise → what a money box starts with: 1500050 → "15000.50". */
export const paiseToTyped = (paise: number) => (paise % 100 ? `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}` : String(paise / 100));
