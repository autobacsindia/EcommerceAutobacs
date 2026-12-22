import { SITE_URL } from '@/lib/siteUrl';
import { formatDateIST, formatTimeIST } from '@/lib/datetime';

/*
  The words a GTM salesperson sends with their coupon. Text only: the discount,
  minimum and expiry come from the coupon the SERVER made, never from the form.
*/

export type CouponForMessage = {
  code: string;
  name: string;
  type: 'percentage' | 'fixed';
  value: number;
  maxDiscount: number | null;
  minOrder: number;
  expiresAt: string | null;
  customer: { phone: string; name: string } | null;
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** "₹2,000 off" / "5% off (up to ₹2,500)" */
export function offText(c: Pick<CouponForMessage, 'type' | 'value' | 'maxDiscount'>): string {
  if (c.type === 'fixed') return `${inr(c.value)} off`;
  return c.maxDiscount ? `${c.value}% off (up to ${inr(c.maxDiscount)})` : `${c.value}% off`;
}

/** "4:30 PM, 22 Dec 2026" in India time. */
export const validTill = (iso: string | null) => (iso ? `${formatTimeIST(iso)}, ${formatDateIST(iso)}` : '');

const shopUrl = () => SITE_URL || 'https://autobacsindia.com';

/** WhatsApp message (WhatsApp shows *text* in bold). */
export function whatsappMessage(c: CouponForMessage, seller: string): string {
  const hi = c.customer?.name ? `Hi ${c.customer.name}!` : 'Hi!';
  return [
    `${hi} 🎁 Here is your Autobacs India gift coupon: *${c.name}*`,
    '',
    `*${offText(c)}* on your order of ${inr(c.minOrder)} or more.`,
    `Code: *${c.code}*`,
    c.expiresAt ? `Valid till ${validTill(c.expiresAt)}. One use, for your mobile number only.` : 'One use, for your mobile number only.',
    '',
    `Shop at ${shopUrl()} and enter the code at checkout.`,
    seller ? `— ${seller}, Autobacs India` : '— Autobacs India',
  ].join('\n');
}

/** Email subject + plain-text body (opens in the salesperson's own mail app). */
export function emailMessage(c: CouponForMessage, seller: string): { subject: string; body: string } {
  const hi = c.customer?.name ? `Dear ${c.customer.name},` : 'Hello,';
  return {
    subject: `Your Autobacs India gift coupon: ${offText(c)}`,
    body: [
      hi,
      '',
      'Thank you for speaking with us. Here is the gift coupon we promised.',
      '',
      `${c.name}`,
      `${offText(c)} on your order of ${inr(c.minOrder)} or more`,
      `Coupon code: ${c.code}`,
      c.expiresAt ? `Valid till: ${validTill(c.expiresAt)}` : '',
      '',
      `How to use it: add your products at ${shopUrl()}, enter the code at checkout and pay online.`,
      'The coupon works once, on an order placed with your mobile number.',
      '',
      'Warm regards,',
      seller ? `${seller}\nAutobacs India` : 'Autobacs India',
    ].filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n'),
  };
}
