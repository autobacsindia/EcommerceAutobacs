/**
 * The live "am I at work?" sign on Today.
 *
 * This MIRRORS the server's fence (Back-end/server/services/hr/attendance/geo.js
 * `fenceVerdict` + the accuracy check in punchService) so the phone can say
 * "Inside Main office · 40 m" before anyone taps. It is a guide only: the
 * server re-checks every punch and its answer is the one that counts.
 */
import type { WorkSite } from '../api/types';
import { distanceM } from './format';

export type Fix = { lat: number; lng: number; accuracyM: number | null; mocked?: boolean };

export type FenceSign =
  /** HR lets this person clock in from anywhere. */
  | { kind: 'anywhere' }
  /** No work site set up for this person. */
  | { kind: 'no_site' }
  /** A fake-location app supplied the position; the server refuses it. */
  | { kind: 'mocked' }
  /** GPS is too rough to tell (the server refuses a fix this rough too). */
  | { kind: 'imprecise'; accuracyM: number | null; maxAccuracyM: number }
  | { kind: 'inside'; site: WorkSite; distanceM: number }
  /** `awayM` = how far past the edge of the nearest site's circle. */
  | { kind: 'outside'; site: WorkSite; distanceM: number; awayM: number };

/** Server default (HrSettings.gpsMaxAccuracyM) when an older server omits it. */
export const DEFAULT_MAX_ACCURACY_M = 100;

/**
 * The nearest site by distance to its EDGE (so a big site you are inside wins
 * over a small one whose centre is closer) — the same pick the server makes.
 */
export function nearestSite(fix: { lat: number; lng: number }, sites: WorkSite[]): { site: WorkSite; distanceM: number } | null {
  let best: { site: WorkSite; distanceM: number } | null = null;
  for (const site of sites) {
    const d = distanceM(fix, site);
    if (!best || d - site.radiusM < best.distanceM - best.site.radiusM) best = { site, distanceM: d };
  }
  return best;
}

export function fenceSign(
  fix: Fix,
  sites: WorkSite[],
  opts: { anywhereAllowed?: boolean; maxAccuracyM?: number | null } = {},
): FenceSign {
  if (opts.anywhereAllowed) return { kind: 'anywhere' };
  if (!sites.length) return { kind: 'no_site' };
  if (fix.mocked) return { kind: 'mocked' };
  const maxAccuracyM = opts.maxAccuracyM && opts.maxAccuracyM > 0 ? opts.maxAccuracyM : DEFAULT_MAX_ACCURACY_M;
  if (fix.accuracyM == null || fix.accuracyM > maxAccuracyM) return { kind: 'imprecise', accuracyM: fix.accuracyM, maxAccuracyM };
  const best = nearestSite(fix, sites);
  if (!best) return { kind: 'no_site' };
  if (best.distanceM <= best.site.radiusM) return { kind: 'inside', site: best.site, distanceM: best.distanceM };
  return { kind: 'outside', site: best.site, distanceM: best.distanceM, awayM: best.distanceM - best.site.radiusM };
}

/** "320 m" / "1.4 km" */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(0, Math.round(m))} m`;
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** The words on the sign. */
export function fenceText(sign: FenceSign): { title: string; detail: string; tone: 'ok' | 'warn' | 'bad' | 'info' } {
  switch (sign.kind) {
    case 'anywhere':
      return { title: 'You can clock in from anywhere', detail: 'HR has allowed this for you.', tone: 'info' };
    case 'no_site':
      return { title: 'No work site set', detail: 'Ask HR to add your office.', tone: 'warn' };
    case 'mocked':
      return { title: 'Fake location app is on', detail: 'Turn it off to clock in.', tone: 'bad' };
    case 'imprecise':
      return {
        title: 'Finding your location…',
        detail: sign.accuracyM == null
          ? 'Step outside or near a window.'
          : `Accurate to ${formatDistance(sign.accuracyM)} — needs ${formatDistance(sign.maxAccuracyM)}. Step outside or near a window.`,
        tone: 'warn',
      };
    case 'inside':
      return { title: `Inside ${sign.site.name}`, detail: `${formatDistance(sign.distanceM)} from the centre · you can clock in`, tone: 'ok' };
    case 'outside':
      return {
        title: `Outside ${sign.site.name}`,
        detail: `${formatDistance(sign.awayM)} outside the allowed area · move closer to clock in`,
        tone: 'bad',
      };
  }
}
