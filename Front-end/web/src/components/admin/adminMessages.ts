/**
 * What the admin screens say once the server has saved an action (components/ui/ActionMessage).
 * Pure functions, from the server's answer where it sends one. Never a UTR, PAN or bank detail.
 */
import { quoted, type ActionMessageInput } from '@/components/ui/ActionMessage';
import type { ReturnRequest } from '@/lib/types';

const inr = (n?: number) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const paise = (p?: number) => inr((p ?? 0) / 100);

/* ── Returns ─────────────────────────────────────────────────────────────── */

/** The server emails the customer's website account; a guest has none. */
const EMAILED = 'The customer gets an email if they have a website account.';

export type ReturnStep = 'approve' | 'reject' | 'courier' | 'received' | 'pass' | 'fail' | 'offline-received' | 'refund' | 'revert' | 'recorded';
export type ReturnAnswer = {
  message?: string;
  warnings?: string[];
  request?: { status?: string; courier?: ReturnRequest['courier'] };
  refund?: { status?: string; amount?: number; method?: string };
};

/** `r` is the return as it was on screen before the step; `note` is the reason or note typed. */
export function adminReturnMessage(step: ReturnStep, r: Pick<ReturnRequest, '_id' | 'courier' | 'status'> & { order?: { orderNumber?: string } | null }, res: ReturnAnswer = {}, note = ''): ActionMessageInput {
  const name = `Return ${r._id.slice(-8).toUpperCase()}`;
  const ref = `return ${r._id.slice(-8).toUpperCase()}`;
  const order = r.order?.orderNumber ? `Order ${r.order.orderNumber}. ` : '';
  const msg = (title: string, detail?: string, next?: string): ActionMessageInput => ({ id: `return:${r._id}`, title, detail, next });
  switch (step) {
    case 'recorded':
      return msg(`${name} recorded`, `${order}Reason noted: ${quoted(note)}.`,
        res.request?.status === 'received' ? 'send or record the refund. Nothing has been paid yet.' : 'open it and record each step.');
    case 'approve': return msg(`${name} approved`, `${order}${EMAILED}`, 'book the courier pickup.');
    case 'reject': return msg(`${name} rejected`, `${order}Reason: ${quoted(note)}. ${EMAILED}`);
    case 'courier': {
      const now = res.request?.courier;
      const facts = `${now?.provider}, tracking number ${now?.trackingNumber}.`;
      if (r.status !== 'courier_booked') return msg(`Pickup booked for ${ref}`, `${facts} ${EMAILED}`, 'mark it received when it reaches the warehouse.');
      // The server saves and emails nothing when the details are the same.
      return now?.provider === r.courier?.provider && now?.trackingNumber === r.courier?.trackingNumber
        ? msg(`Courier details for ${ref} were already the same`, 'Nothing changed and no email was sent.')
        : msg(`Courier details corrected for ${ref}`, `${facts} ${EMAILED}`);
    }
    case 'received': return msg(`${name} received at the warehouse`, `${order}${EMAILED}`, 'inspect the item.');
    case 'pass': return msg(`${name} passed inspection`, `${order}The customer has not been paid yet.`, 'send the refund.');
    case 'fail': return msg(`${name} failed inspection`, `${order}There is no refund. Reason: ${quoted(note)}. ${EMAILED}`);
    case 'offline-received': return msg(`${name} marked as returned in person`, `${order}Inspection is passed. Note: ${quoted(note)}.`, 'send or record the refund. Nothing has been paid yet.');
    case 'refund': {
      const amount = inr(res.refund?.amount);
      if (res.refund?.method === 'offline') {
        return res.warnings?.length
          ? { ...msg(`${amount} recorded as refunded for ${ref}`, res.message), tone: 'warning' }
          : msg(`${amount} recorded as refunded for ${ref}`, `${order}No money was sent by this system.`);
      }
      return res.refund?.status === 'completed'
        ? msg(`${amount} refunded for ${ref}`, `${order}The money is back in the customer’s original payment method.`)
        : msg(`Refund of ${amount} sent for ${ref}`, `${order}The money is on its way, not with the customer yet.`, 'it reaches them in 5–9 business days.');
    }
    case 'revert':
      return { ...msg(`Refund record withdrawn for ${ref}`, `${res.message ?? order} Reason: ${quoted(note)}.`.trim(), 'record the right refund.'), ...(res.warnings?.length ? { tone: 'warning' as const } : {}) };
  }
}

/* ── Coupons ─────────────────────────────────────────────────────────────── */

type CouponFacts = { _id?: string; code: string; type: string; value: number; visibility?: string; isActive?: boolean };

export function couponMessage(act: 'created' | 'changed' | 'on' | 'off' | 'deleted', c: CouponFacts): ActionMessageInput {
  const id = `coupon:${c._id ?? c.code}`;
  const name = `Coupon ${c.code}`;
  const gives = c.type === 'percentage' ? `${c.value}% off` : c.type === 'fixed' ? `${inr(c.value)} off` : 'Free shipping';
  switch (act) {
    case 'created':
    case 'changed':
      return {
        id, title: `${name} ${act}`,
        detail: `${gives}, ${c.visibility === 'public' ? 'shown to customers' : 'hidden from customers'}. ${c.isActive ? 'It is on: customers can use it within its dates and limits.' : 'It is off: nobody can use it yet.'}`,
      };
    case 'on': return { id, title: `${name} switched on`, detail: `${gives}. Customers can use it within its dates and limits.` };
    case 'off': return { id, title: `${name} switched off`, detail: 'Nobody can use it until you switch it on again.' };
    case 'deleted': return { id, title: `${name} deleted`, detail: 'Nobody can use it any more. This cannot be undone.' };
  }
}

/* ── Users ───────────────────────────────────────────────────────────────── */

export const salesRepMessage = (u: { _id: string; name: string }, on: boolean): ActionMessageInput => ({
  id: `user:${u._id}`,
  title: on ? `${u.name} is now a sales person` : `${u.name} is no longer a sales person`,
});

export const userDeletedMessage = (id: string, name?: string): ActionMessageInput => ({
  id: `user:${id}`, title: `Account of ${name || 'this user'} deleted`, detail: 'They cannot sign in any more. This cannot be undone.',
});

/* ── Reviews ─────────────────────────────────────────────────────────────── */

type ReviewFacts = { id: string; by?: string; product?: string };
export type ReviewAct = 'approved' | 'rejected' | 'deleted' | 'testimonial-on' | 'testimonial-off' | 'added';

export function reviewMessage(act: ReviewAct, r: ReviewFacts): ActionMessageInput {
  const who = r.by ? `Review by ${r.by}` : 'The review';
  const on = r.product ? `On ${r.product}. ` : '';
  const say: Record<ReviewAct, [string, string]> = {
    approved: [`${who} approved`, `${on}Customers can see it on the website.`],
    rejected: [`${who} rejected`, `${on}Customers cannot see it.`],
    deleted: [`${who} deleted`, `${on}This cannot be undone.`],
    added: [`${who} added`, on.trim()],
    'testimonial-on': [`${who} marked as a testimonial`, 'It can show on the home page once it is approved.'],
    'testimonial-off': [`${who} is no longer a testimonial`, 'It does not show in the home page testimonials.'],
  };
  return { id: `review:${r.id}`, title: say[act][0], detail: say[act][1] || undefined };
}

/* ── Affiliates ──────────────────────────────────────────────────────────── */

type AffiliateFacts = {
  _id: string; name: string; code?: string | null; commissionPercent?: number; repeatCommissionPercent?: number | null;
  discountPercent?: number; tdsPercent?: number;
};
export type AffiliateAct = 'approved' | 'declined' | 'suspended' | 'reinstated' | 'terms' | 'details';

export function affiliateMessage(act: AffiliateAct, a: AffiliateFacts, reason = ''): ActionMessageInput {
  const msg = (title: string, detail?: string): ActionMessageInput => ({ id: `affiliate:${a._id}`, title, detail });
  const terms = `Commission ${a.commissionPercent}%${a.repeatCommissionPercent != null ? `, repeat customers ${a.repeatCommissionPercent}%` : ''}, buyer discount ${a.discountPercent}%`;
  switch (act) {
    case 'approved': return msg(`${a.name} approved as an affiliate`, `Code ${a.code}. ${terms}. They get an email with their code and link.`);
    case 'declined': return msg(`Application from ${a.name} declined`, 'Their PAN and bank details are deleted. No email is sent, so tell them yourself if needed.');
    case 'suspended': return msg(`${a.name} suspended`, `${reason ? `Reason: ${quoted(reason)}. ` : ''}No email is sent to them.`);
    case 'reinstated': return msg(`${a.name} is active again`, a.code ? `Code ${a.code} works again.` : undefined);
    case 'terms': return msg(`Terms saved for ${a.name}`, `${terms}${a.tdsPercent != null ? `, TDS ${a.tdsPercent}%` : ''}. A commission change applies to new orders only.`);
    // Which details, or what they are, is private.
    case 'details': return msg(`Payout details saved for ${a.name}`, 'They are used for the next payout.');
  }
}

type PayoutFacts = { _id: string; netPaise?: number };
export function payoutMessage(act: 'built' | 'paid' | 'failed', who: string, p: PayoutFacts, reason = ''): ActionMessageInput {
  const id = `payout:${p._id}`;
  switch (act) {
    case 'built': return { id, title: `Payout ready for ${who}`, detail: `${p.netPaise != null ? `${paise(p.netPaise)} to transfer. ` : ''}No money has been sent yet.`, next: 'transfer it from the bank, then press Mark paid and enter the bank reference.' };
    case 'paid': return { id, title: `Payout to ${who} marked as paid`, detail: `${paise(p.netPaise)}. They get an email about it.` };
    case 'failed': return { id, title: `Payout to ${who} marked as failed`, detail: `${paise(p.netPaise)} goes back to what we owe them.${reason ? ` Reason: ${quoted(reason)}.` : ''}`, next: 'build a new payout when you are ready.' };
  }
}
