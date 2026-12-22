/**
 * GTM Follow-ups (RV web /team/follow-ups, followUpTabs.ts): one place to follow up
 * every lead source. Each tab REUSES an existing list — Website leads by ?source=,
 * Meta leads (optionally one sheet tab) — plus the checkout-rescue list. No second
 * list, no second follow-up record. Tested in tests/followUps.test.ts.
 */
import { rupees } from './format';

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
      {
        key: 'rescue',
        label: 'Rescue: didn\'t pay',
        note: 'Customers whose website payment failed, expired or was cancelled in the last 30 days and who have not paid since. Biggest first. Send gives them a fresh payment link at today\'s price on WhatsApp.',
      },
      { key: 'checkout', label: 'Failed at checkout', source: 'payment_failed,payment_cancelled' },
      { key: 'payment', label: 'Stuck at payment', source: 'payment_pending' },
      { key: 'cart', label: 'Abandoned cart', source: 'cart_abandoned' },
      {
        key: 'cancelled',
        label: 'Cancelled orders',
        source: 'order_cancelled',
        note: 'Customers who cancelled an order. Call them to win them back. This is not the refunds list: refunds are handled by Accounts only.',
      },
    ],
  },
];

export const tabOf = (key: string | null | undefined, tabs: readonly FollowUpTab[] = FOLLOW_UP_TABS): FollowUpTab => tabs.find((t) => t.key === key) ?? tabs[0];
export const subOf = (tab: FollowUpTab, key: string | null | undefined): FollowUpSub | null =>
  (tab.subs ? tab.subs.find((s) => s.key === key) ?? tab.subs[0] : null);

/** Project enquiries on the Meta sheet live on a tab named for them. */
export const PROJECT_TAB = /project/i;
/** The Meta sheet tab to show for project enquiries, or '' when none is named for them. */
export function projectTabOf(tabs: readonly { name: string }[] | undefined): string {
  return (tabs ?? []).find((t) => PROJECT_TAB.test(t.name))?.name ?? '';
}

// ── checkout rescue (backend services/checkoutRescueService.js) ──────────────

/** One customer on GET /staff/checkout-rescue (shapeRow). */
export type RescueRow = {
  leadId: string;
  name: string;
  phoneEnd: string;
  /** Only for the person following up, the GTM head and admin. */
  phone: string | null;
  amount: number;
  attempts: number;
  reason: string;
  lastAt: string;
  items: { name: string; variant: string | null; quantity: number }[];
  followingUp: { name: string; mine: boolean } | null;
  rescue:
    | { state: 'creating' | 'ready'; at: string; byName: string; total: number | null; sends: number; nextAt: string | null;
      message: { status: string; words: string; error: string | null; at: string } | null }
    | { state: 'failed'; at: string; byName: string; note: string }
    | null;
  canSend: boolean;
  blocked: string | null;
};
export type RescuePage = { rows: RescueRow[]; nextCursor: string | null; templateReady: boolean; canSend: boolean; lookbackDays: number; gapDays: number };
/** GET /staff/checkout-rescue/:leadId/quote — today's price, from the server. */
export type RescueQuote = {
  total: number; previousTotal: number; changed: boolean; note: string;
  lines: { name: string; variant: string | null; quantity: number; price: number }[];
};
/** POST /staff/checkout-rescue/:leadId/send { expectedTotal } */
export type RescueSendResult = { outcome: 'sent' | 'not_sent' | 'retrying'; message: string; total: number };

/** "Seat cover (Black) × 2, Mat" */
export function itemsLine(items: RescueRow['items']): string {
  return items.map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ''}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ');
}

/** What happened to the last rescue message, in words. `when` formats an ISO time. */
export function rescueStatusLine(r: RescueRow['rescue'], when: (iso: string) => string): { text: string; tone: 'bad' | 'grey' } {
  if (!r) return { text: 'Not messaged yet', tone: 'bad' };
  if (r.state === 'failed') return { text: `Last try by ${r.byName} did not make a link: ${r.note}`, tone: 'grey' };
  if (r.state === 'creating') return { text: `${r.byName} is sending a link…`, tone: 'grey' };
  return {
    text: `Link for ${r.total != null ? rupees(r.total) : '—'} sent by ${r.byName}, ${when(r.at)}${r.message ? ` · ${r.message.words}` : ''}`,
    tone: 'grey',
  };
}
