/**
 * Feature switches screen (Developer head): who may change them and the risky-switch
 * check, as pure functions so they are tested. The SERVER is the authority
 * (PATCH /features/manage/:app/:key is Developer-head only and checks `confirm`);
 * these only decide what the phone shows.
 */
import type { Me } from '../api/types';

export type FeatureSwitch = {
  key: string;
  label: string;
  description: string;
  risky: boolean;
  defaultEnabled: boolean;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type FeatureApp = {
  app: string;
  label: string;
  audience: 'public' | 'staff';
  flags: FeatureSwitch[];
};

/** Only the Developer head changes switches. The admin may look (same as the web panel). */
export function canChangeSwitches(me: Pick<Me, 'role' | 'staff'> | null | undefined): boolean {
  return !!me && me.role === 'staff' && me.staff?.team === 'developer' && !!me.staff?.isHead;
}

/** Turning a risky switch OFF needs its name typed: same rule as the server (case and outer spaces ignored). */
export function confirmMatches(label: string, typed: string): boolean {
  return typed.trim().toLowerCase() === label.trim().toLowerCase();
}

/** "2 off" badge for an app tab. */
export function offCount(app: FeatureApp): number {
  return app.flags.filter((f) => !f.enabled).length;
}
