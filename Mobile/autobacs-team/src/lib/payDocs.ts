/** Pure helpers for pay papers (no native imports, so the API layer and tests can use them). */

/** '2025-26' → 'FY 2025-26'. */
export const fyShort = (fy: string) => `FY ${fy}`;

/** '2025-26' → 'April 2025 – March 2026' (the Indian financial year). */
export function fyRange(fy: string): string {
  const m = /^(\d{4})-\d{2}$/.exec(fy);
  if (!m) return fy;
  const y = Number(m[1]);
  return `April ${y} – March ${y + 1}`;
}

/** File name the PDF is saved under on the phone (what the receiver sees). */
export const statementFileName = (fy: string) => `Salary-statement-FY${fy.replace(/[^0-9-]/g, '')}.pdf`;
