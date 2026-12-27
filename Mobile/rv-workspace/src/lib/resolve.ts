/** Words and rules of the Resolve form, the same as RV web's ResolveControl. Tested in tests/resolve.test.ts. */
import type { ResolutionEntry, Resolved, ResolveInfo } from '../api/resolve';

/** "Resolved by Priya, 27 Dec, 4:10 pm: Wrong number" / "Opened again by Priya, 27 Dec, 5 pm". */
export function resolvedLine(r: (Resolved & { type?: undefined }) | ResolutionEntry, fmt: (iso: string) => string): string {
  const what = r.type === 'reopen' ? 'Opened again' : 'Resolved';
  return `${what}${r.by ? ` by ${r.by}` : ''}${r.at ? `, ${fmt(r.at)}` : ''}${r.label ? `: ${r.label}` : ''}`;
}

/** True while the form cannot be sent. */
export function resolveMissing(info: Pick<ResolveInfo, 'reasons'> | undefined, reason: string, note: string): boolean {
  const chosen = info?.reasons.find((r) => r.key === reason);
  return !chosen || (chosen.needsNote && !note.trim());
}

/** What resolving does not touch, so nobody thinks it did. */
export function stillOpen(what: 'lead' | 'chat', info: Pick<ResolveInfo, 'otherOpenLeads' | 'openQuotations'>): string[] {
  const out: string[] = [];
  if (info.otherOpenLeads > 0) {
    out.push(what === 'chat'
      ? 'This customer also has an open lead. It stays open: resolve it separately if you are done with it.'
      : `This customer has ${info.otherOpenLeads} other open lead${info.otherOpenLeads === 1 ? '' : 's'}. Only this one is resolved.`);
  }
  if (info.openQuotations.length) out.push(`Quotation ${info.openQuotations.join(', ')} is still open and is not changed. Cancel it separately if it is not needed.`);
  return out;
}
