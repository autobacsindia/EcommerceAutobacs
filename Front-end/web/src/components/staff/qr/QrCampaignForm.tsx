'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateIST } from '@/lib/datetime';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '../sales/types';
import { box, btn, input, primary, type QrCampaign, type QrRules } from './types';

/** An ISO time as the India calendar day it falls on, for <input type="date">. */
export const istDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '');
const startOf = (day: string) => (day ? `${day}T00:00:00+05:30` : null);
const endOf = (day: string) => (day ? `${day}T23:59:59+05:30` : null);
export const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** Create a campaign, or change one. The link name is fixed once made: it is inside printed QRs. */
export default function QrCampaignForm({ campaign, rules, onDone, onCancel }: {
  campaign: QrCampaign | null; rules: QrRules; onDone: (c: QrCampaign) => void; onCancel: () => void;
}) {
  const qc = useQueryClient();
  const [d, setD] = useState({
    name: campaign?.name ?? '', slug: campaign?.slug ?? '', headline: campaign?.headline ?? '',
    start: istDay(campaign?.startsAt ?? null), end: istDay(campaign?.endsAt ?? null),
    max: String(campaign?.maxCoupons ?? rules.defaultMaxCoupons), destination: campaign?.destination ?? '',
    home: campaign?.showOnHome !== false,
  });
  const [slugTouched, setSlugTouched] = useState(false);
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: d.name.trim(), headline: d.headline.trim(), startsAt: startOf(d.start), endsAt: endOf(d.end),
        maxCoupons: Number(d.max), destination: d.destination.trim(), showOnHome: d.home,
      };
      return campaign
        ? apiClient.patch<{ campaign: QrCampaign }>(`/staff/qr-campaigns/${campaign.id}`, body)
        : apiClient.post<{ campaign: QrCampaign }>('/staff/qr-campaigns', { ...body, slug: d.slug });
    },
    onSuccess: ({ campaign: c }) => {
      qc.invalidateQueries({ queryKey: staffKeys.qrCampaigns() });
      showActionMessage({
        id: `qr:${c.id}`, title: `${c.name} ${campaign ? 'saved' : 'created'}`,
        detail: `Up to ${c.maxCoupons.toLocaleString('en-IN')} coupons, ${c.endsAt ? `until ${formatDateIST(c.endsAt)}` : 'no last day set'}.${c.status === 'draft' ? ' It is a draft: nobody can get a coupon yet.' : ''}`,
      });
      onDone(c);
    },
  });

  return (
    <form className={`${box} space-y-4`} aria-label={campaign ? 'Change campaign' : 'New campaign'}
      onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(); }}>
      <h2 className="text-lg font-semibold text-gray-900">{campaign ? 'Change campaign' : 'New campaign'}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <L label="Name" hint="Only staff see this.">
          <input className={input} required minLength={3} maxLength={80} value={d.name} placeholder="New Year 2027"
            onChange={(e) => set({ name: e.target.value, ...(campaign || slugTouched ? {} : { slug: slugOf(e.target.value) }) })} />
        </L>
        <L label="Link name" hint={campaign ? 'Fixed, because it is inside your QR codes.' : 'Goes inside the QR and cannot be changed later.'}>
          <input className={input} required disabled={!!campaign} value={d.slug} maxLength={40}
            onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }); }} />
        </L>
        <L label="First day (optional)" hint="Empty means as soon as it is live."><input type="date" className={input} value={d.start} onChange={(e) => set({ start: e.target.value })} /></L>
        <L label="Last day" hint="Every coupon ends at 11:59 PM on this day. Changing it later does not change coupons already given."><input type="date" className={input} value={d.end} onChange={(e) => set({ end: e.target.value })} /></L>
        <L label="Coupons to give out" hint="It stops by itself at about this number."><input inputMode="numeric" className={input} required value={d.max} onChange={(e) => set({ max: e.target.value.replace(/\D/g, '') })} /></L>
        <L label="Headline (optional)" hint="The big line customers see. No percentages."><input className={input} maxLength={90} value={d.headline} placeholder="There’s a surprise waiting for you." onChange={(e) => set({ headline: e.target.value })} /></L>
        <L label="Send the QR somewhere else (optional)" hint="A page on our own site, like /products. Leave empty for the coupon page."><input className={input} value={d.destination} placeholder="/products" onChange={(e) => set({ destination: e.target.value })} /></L>
      </div>
      <label className="flex items-start gap-2.5 text-sm text-gray-900">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-700" checked={d.home} onChange={(e) => set({ home: e.target.checked })} />
        <span>
          <span className="font-medium">Show a “Generate coupon” button in the home page banner</span>
          <span className="mt-0.5 block text-xs text-gray-500">Every visitor sees it, only while this is live and coupons are left. If two are live, the newest one is shown. Not shown if you send the QR to another page.</span>
        </span>
      </label>
      {save.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(save.error, 'Could not save. Please try again.')}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={save.isPending}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{campaign ? 'Save changes' : 'Create draft'}</button>
        <button type="button" className={btn} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function L({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-gray-900">{label}</span>
      {children}
      <span className="mt-1 block text-xs text-gray-500">{hint}</span>
    </label>
  );
}
