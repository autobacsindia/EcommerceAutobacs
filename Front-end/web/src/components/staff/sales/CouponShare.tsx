'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, Mail, MessageCircle, Share2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import GiftCard from './GiftCard';
import { emailMessage, whatsappMessage, type CouponForMessage } from './couponMessages';

/*
  Sending a GTM gift coupon. Everything opens on the SALESPERSON's own device —
  their WhatsApp, their mail app — so nothing is sent automatically and no
  marketing mail goes through our transactional email service (ZeptoMail).
  Each action is noted in the coupon's history (POST …/share); a failed note
  never blocks the send.
*/

export type ShareChannel = 'whatsapp' | 'email' | 'download' | 'copy';

/** wa.me link to the customer's number with the message filled in. */
export function whatsappLink(c: CouponForMessage, seller: string): string {
  const to = c.customer?.phone ? `91${c.customer.phone}` : '';
  return `https://wa.me/${to}?text=${encodeURIComponent(whatsappMessage(c, seller))}`;
}

/** mailto: with subject + body; the salesperson types the customer's address. */
export function emailLink(c: CouponForMessage, seller: string): string {
  const { subject, body } = emailMessage(c, seller);
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const fileName = (c: CouponForMessage) => `autobacs-gift-${c.code}.png`;

const btn = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold disabled:opacity-50';

export default function CouponShare({ coupon, couponId, seller }: { coupon: CouponForMessage; couponId: string; seller: string }) {
  const qc = useQueryClient();
  const card = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<'' | 'download' | 'share'>('');
  const [error, setError] = useState('');

  const note = (channel: ShareChannel) => {
    apiClient.post(`/staff/sales-coupons/${couponId}/share`, { channel })
      .then(() => qc.invalidateQueries({ queryKey: staffKeys.salesCoupons() }))
      .catch(() => {});
  };

  const png = async (): Promise<Blob> => {
    if (!card.current) throw new Error('no card');
    const { toBlob } = await import('html-to-image');
    const blob = await toBlob(card.current, { pixelRatio: 3, cacheBust: true, backgroundColor: '#ffffff' });
    if (!blob) throw new Error('no image');
    return blob;
  };

  const download = async () => {
    setBusy('download'); setError('');
    try {
      const url = URL.createObjectURL(await png());
      const a = document.createElement('a');
      a.href = url; a.download = fileName(coupon); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      note('download');
    } catch {
      setError('Could not make the picture. Please try again, or send the WhatsApp message.');
    } finally { setBusy(''); }
  };

  // Phones: share the card picture straight into WhatsApp / Gmail / any app.
  const canShareFiles = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const shareCard = async () => {
    setBusy('share'); setError('');
    try {
      const file = new File([await png()], fileName(coupon), { type: 'image/png' });
      if (!navigator.canShare?.({ files: [file] })) { await download(); return; }
      await navigator.share({ files: [file], text: whatsappMessage(coupon, seller) });
      note('whatsapp');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError('Could not share the picture. Use Download instead.');
    } finally { setBusy(''); }
  };

  return (
    <div className="mt-4 space-y-3">
      <GiftCard ref={card} coupon={coupon} seller={seller} />
      <div className="flex flex-wrap gap-2">
        <a href={whatsappLink(coupon, seller)} target="_blank" rel="noopener noreferrer" onClick={() => note('whatsapp')}
          className={`${btn} bg-[#128C4A] text-[#fff] hover:bg-[#0f7a40]`}>
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </a>
        <a href={emailLink(coupon, seller)} onClick={() => note('email')}
          className={`${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>
          <Mail className="h-4 w-4" /> Email
        </a>
        <button type="button" onClick={download} disabled={!!busy}
          className={`${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>
          {busy === 'download' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download card
        </button>
        {canShareFiles && (
          <button type="button" onClick={shareCard} disabled={!!busy}
            className={`${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>
            {busy === 'share' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />} Share card
          </button>
        )}
      </div>
      <p className="text-xs text-gray-500">
        WhatsApp opens a chat with the customer&apos;s number and the message ready. Email opens your mail app — type the
        customer&apos;s address. On a phone, “Share card” sends the picture itself.
      </p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
