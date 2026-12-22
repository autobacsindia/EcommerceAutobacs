import { forwardRef } from 'react';
import { SITE_URL } from '@/lib/siteUrl';
import { offText, validTill, type CouponForMessage } from './couponMessages';

/*
  The gift card a GTM salesperson sends (design from the coupon-gift-email work:
  brand green, white code panel, Montserrat). Literal colours on purpose: it is a
  picture, so it must look the same in the panel's dark theme. Plain HTML so html-to-image can turn
  it into a PNG for download / sharing; no external images except our own logo.
*/

const GREEN = '#0A5C35';
const GREEN_DARK = '#084a2b';
const GOLD = '#D9B45A';
const PAPER = '#ffffff';

const shopHost = () => {
  try { return new URL(SITE_URL).host.replace(/^www\./, ''); } catch { return 'autobacsindia.com'; }
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** The big headline: "₹2,000" or "5%". */
const headline = (c: CouponForMessage) => (c.type === 'fixed' ? inr(c.value) : `${c.value}%`);

type Props = { coupon: CouponForMessage; seller: string };

const GiftCard = forwardRef<HTMLDivElement, Props>(function GiftCard({ coupon: c, seller }, ref) {
  const sub = c.type === 'percentage' && c.maxDiscount ? `OFF · up to ${inr(c.maxDiscount)}` : 'OFF';
  return (
    <div
      ref={ref}
      data-testid="gift-card"
      className="relative w-full max-w-[420px] overflow-hidden rounded-[22px] shadow-xl ring-1 ring-black/5"
      style={{ background: PAPER, fontFamily: 'var(--font-montserrat), Montserrat, Arial, sans-serif' }}
    >
      {/* Header: logo + "Gift card" */}
      <div className="flex items-center justify-between gap-3 px-6 pb-4 pt-5">
        {/* eslint-disable-next-line @next/next/no-img-element -- html-to-image needs a plain same-origin <img> */}
        <img src="/images/autobacs-logo.png" alt="Autobacs India" className="h-8 w-auto" crossOrigin="anonymous" />
        <span className="text-sm font-bold uppercase tracking-[0.18em]" style={{ color: '#706F72' }}>Gift card</span>
      </div>

      {/* Green body with a gold ribbon */}
      <div className="relative px-6 pb-6 pt-7 text-[#fff]" style={{ background: `linear-gradient(150deg, ${GREEN} 0%, ${GREEN_DARK} 100%)` }}>
        <div aria-hidden className="absolute inset-y-0 right-10 w-3" style={{ background: GOLD, opacity: 0.9 }} />
        <div aria-hidden className="absolute right-[26px] top-4 h-10 w-10 rotate-45 rounded-md border-4" style={{ borderColor: GOLD }} />
        <div className="relative pr-16">
          <p className="text-[15px] font-semibold opacity-90">{c.customer?.name ? `For ${c.customer.name}` : 'A gift for you'}</p>
          <p className="mt-1 text-[13px] font-semibold uppercase tracking-wide" style={{ color: GOLD }}>{c.name}</p>
          <p className="mt-2 whitespace-nowrap text-[64px] font-extrabold leading-none tracking-tight">{headline(c)}</p>
          <p className="mt-1 text-lg font-bold tracking-wide">{sub}</p>
          <p className="mt-2 text-[15px] font-semibold leading-snug opacity-95">on your order of {inr(c.minOrder)} or more</p>
        </div>

        <div className="relative mt-5 rounded-xl px-4 py-3 text-center text-[#111827]" style={{ background: PAPER }}>
          <p className="text-[12px] font-medium text-[#6b7280]">Your coupon code</p>
          <p className="select-all text-[30px] font-extrabold tracking-[0.08em]" style={{ color: GREEN }}>{c.code}</p>
          {c.expiresAt && <p className="text-[12px] font-semibold text-[#4b5563]">Valid till {validTill(c.expiresAt)}</p>}
        </div>
      </div>

      {/* Terms */}
      <div className="space-y-1 px-6 py-4 text-[12px] leading-relaxed text-[#4b5563]">
        <p>Shop at <b className="text-[#111827]">{shopHost()}</b>, enter the code at checkout and pay online.</p>
        <p>{offText(c)} · one use, on an order placed with your mobile number.</p>
        {seller && <p>Your Autobacs expert: <b className="text-[#111827]">{seller}</b></p>}
      </div>
    </div>
  );
});

export default GiftCard;
