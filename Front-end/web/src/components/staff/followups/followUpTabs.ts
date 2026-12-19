/**
 * The GTM Follow-ups screen (owner-approved 2026-12-16): one place to follow up every
 * lead source. Each tab REUSES an existing list (Website leads, Meta leads, WhatsApp
 * chats) with a filter: no second list, no second follow-up record.
 *
 * `source` is the GTM leads list's ?source= (lead signals, checked on the server).
 */
export type FollowUpSub = { key: string; label: string; source?: string; note?: string };
export type FollowUpTab = { key: string; label: string; hint: string; subs?: readonly FollowUpSub[] };

export const FOLLOW_UP_TABS: readonly FollowUpTab[] = [
  { key: 'waplify', label: 'Waplify', hint: 'Every customer WhatsApp chat. Reply here, photos included.' },
  { key: 'meta', label: 'Meta', hint: 'Enquiries from Facebook and Instagram ads (the sales lead sheet).' },
  { key: 'rexa', label: 'Rexa', hint: 'Chats our WhatsApp AI handed to a person: a discount, a call, a part we do not list.' },
  {
    key: 'projects',
    label: 'Project enquiries',
    hint: 'People planning a build with us.',
    subs: [
      { key: 'website', label: 'From the website', source: 'consultation' },
      { key: 'meta', label: 'From Meta ads' },
    ],
  },
  {
    key: 'website',
    label: 'Website',
    hint: 'People who almost bought on the website.',
    subs: [
      // Sales panel review #2 (owner 2026-12-19): one row per customer who tried to pay and
      // did not, biggest first, with a one-click fresh payment link on WhatsApp.
      {
        key: 'rescue',
        label: 'Rescue: didn\'t pay',
        note: 'Customers whose website payment failed, expired or was cancelled in the last 30 days and who have not paid since. Biggest first. Send gives them a fresh payment link at today\'s price on WhatsApp.',
      },
      { key: 'checkout', label: 'Failed at checkout', source: 'payment_failed,payment_cancelled' },
      { key: 'payment', label: 'Stuck at payment', source: 'payment_pending' },
      { key: 'cart', label: 'Abandoned cart', source: 'cart_abandoned' },
      // Owner 2026-12-16: GTM does NOT see the refunds list (Accounts only). This tab is
      // customers who cancelled an order, to win back — labelled so nobody takes it for refunds.
      {
        key: 'cancelled',
        label: 'Cancelled orders',
        source: 'order_cancelled',
        note: 'Customers who cancelled an order. Call them to win them back. This is not the refunds list: refunds are handled by Accounts only.',
      },
    ],
  },
] as const;

/** Project enquiries on the Meta sheet live on a tab named for them. */
export const PROJECT_TAB = /project/i;

export const tabOf = (key: string | null) => FOLLOW_UP_TABS.find((t) => t.key === key) ?? FOLLOW_UP_TABS[0];
export const subOf = (tab: FollowUpTab, key: string | null) => (tab.subs ? tab.subs.find((s) => s.key === key) ?? tab.subs[0] : null);
