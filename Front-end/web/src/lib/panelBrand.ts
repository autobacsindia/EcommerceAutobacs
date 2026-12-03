/**
 * Staff/admin panel branding — the one place to rename the panel.
 *
 * Shown in the sidebar's logo area of every panel built on PanelShell
 * (/admin, /team, /hr). Staff-facing only: the customer website, customer
 * emails and the Roavion app keep their own Autobacs / Roavion branding.
 */
export const PANEL_BRAND = {
  /** The name beside the badge, matching the RV Employee / Workspace / Chats apps. */
  name: 'RV',
  /** Round Autobacs badge, cut to a transparent circle so it sits on the green sidebar. */
  badge: '/images/autobacs-badge.png',
  badgeAlt: 'Autobacs',
} as const;
