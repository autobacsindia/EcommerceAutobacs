/**
 * Small rules for the Sales playbook screen, tested in tests/webParity1209.test.ts.
 * The words live in ./salesPlaybook (a copy of RV web).
 */
import type { PointsPolicy } from '../api/teams';
import { helpTarget, type HelpRoute } from './help';
import type { Access } from './roles';

/**
 * A step's RV web links as app screens this person may open. Two web pages that are
 * one screen here (Website leads, Meta leads) become one button. The web Dashboard is Home here.
 */
export function playbookLinks(links: readonly { href: string; label: string }[], access: Access): { route: HelpRoute; label: string }[] {
  const out = new Map<HelpRoute, string>();
  for (const l of links) {
    const t = helpTarget(l.href, access, { companyLogin: false });
    if (t?.kind !== 'screen' || out.has(t.route)) continue;
    out.set(t.route, t.route === '/leads' ? 'Leads' : t.route === '/' ? 'Home' : l.label);
  }
  return [...out].map(([route, label]) => ({ route, label }));
}

/** "Up to 5% discount: 85% of the points" for each step (the same lines as RV web). */
export function discountLines(steps: PointsPolicy['discountKeep']): string[] {
  return (steps ?? []).map((s, i, all) => {
    const keep = `${Math.round(s.keep * 100)}% of the points`;
    if (s.maxPercent === 0) return `No discount: ${keep}`;
    if (s.maxPercent == null) return `Above ${all[i - 1]?.maxPercent ?? 0}% discount: ${keep}`;
    return `Up to ${s.maxPercent}% discount: ${keep}`;
  });
}
