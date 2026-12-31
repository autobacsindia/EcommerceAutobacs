'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST } from '@/lib/datetime';
import { errorMessage, rupees } from '../sales/types';
import QrCampaignForm from './QrCampaignForm';
import QrDownload from './QrDownload';
import { QrNumbers, QrPeople } from './QrResults';
import { box, btn, primary, type QrBand, type QrCampaign, type QrList, type QrRules, type QrStatus } from './types';

/*
  QR coupons for staff (backend: services/qrCouponService.js). Marketing and the admin run
  campaigns; Sales sees the same results. The discount table comes from the staff API and
  is never written in this file, because browser code is public.
*/
const STATUS: Record<QrStatus, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-gray-100 text-gray-700' },
  live: { label: 'Live', cls: 'bg-green-100 text-green-800' },
  paused: { label: 'Paused', cls: 'bg-amber-100 text-amber-800' },
  off: { label: 'Stopped', cls: 'bg-red-100 text-red-800' },
};
/** What is true once the server has moved it. */
const MOVED: Record<QrStatus, [string, string]> = {
  draft: ['back to draft', 'Nobody can get a coupon from it.'],
  live: ['live', 'People who scan the QR get real coupons, within its dates and limit.'],
  paused: ['paused', 'No new coupons. The ones already given keep working.'],
  off: ['stopped', 'No new coupons, and the ones people already have do not work.'],
};
const MOVES: Record<QrStatus, { to: QrStatus; label: string; ask: string }[]> = {
  draft: [{ to: 'live', label: 'Go live', ask: 'Go live? People who scan the QR will get real coupons.' }],
  live: [
    { to: 'paused', label: 'Pause', ask: 'Pause? No new coupons. The ones already given keep working.' },
    { to: 'off', label: 'Stop all coupons', ask: 'Stop everything? Coupons people already have will stop working too.' },
  ],
  paused: [
    { to: 'live', label: 'Go live again', ask: 'Go live again? People who scan the QR will get real coupons.' },
    { to: 'off', label: 'Stop all coupons', ask: 'Stop everything? Coupons people already have will stop working too.' },
  ],
  off: [{ to: 'live', label: 'Go live again', ask: 'Go live again? Coupons that have not expired will work again too.' }],
};

export default function QrCampaigns({ canEdit, orderHref, followUps = false }: {
  canEdit: boolean; orderHref: (id: string) => string;
  /** Sales: start on the people who did not buy, with a Follow up button on each. */
  followUps?: boolean;
}) {
  const [picked, setPicked] = useState('');
  const [form, setForm] = useState<'' | 'new' | 'edit'>('');
  const q = useQuery({ queryKey: staffKeys.qrCampaigns(), queryFn: () => apiClient.get<QrList>('/staff/qr-campaigns') });

  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the campaigns.')}</p>;
  const { campaigns, sources, rules } = q.data;
  const c = campaigns.find((x) => x.id === picked) ?? campaigns[0] ?? null;

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-xl">
          <h1 className="text-2xl font-bold text-gray-900">QR coupons</h1>
          <p className="text-sm text-gray-500">People scan the QR, fill in a short form and get a personal coupon. {followUps ? 'Pick someone who did not buy and they become your follow-up.' : 'Everyone who registers is listed here and in the leads.'}</p>
        </div>
        {canEdit && !form && <button type="button" className={primary} onClick={() => setForm('new')}><Plus className="h-4 w-4" /> New campaign</button>}
      </div>

      {form && (
        <QrCampaignForm key={form} campaign={form === 'edit' ? c : null} rules={rules} onCancel={() => setForm('')}
          onDone={(saved) => { setPicked(saved.id); setForm(''); }} />
      )}

      {campaigns.length > 1 && (
        <div role="group" aria-label="Campaigns" className="flex gap-2 overflow-x-auto pb-1">
          {campaigns.map((x) => (
            <button key={x.id} type="button" aria-pressed={x.id === c?.id} onClick={() => { setPicked(x.id); setForm(''); }}
              className={`min-h-10 shrink-0 rounded-lg border px-3 text-sm font-medium ${x.id === c?.id ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
              {x.name} <span className="font-normal text-gray-500">· {STATUS[x.status].label}</span>
            </button>
          ))}
        </div>
      )}

      {!c && !form && <div className={box}><p className="text-sm text-gray-600">No campaigns yet.{canEdit ? ' Make one to get your QR code.' : ' Marketing makes them.'}</p></div>}
      {c && (
        <>
          <Header c={c} canEdit={canEdit} onEdit={() => setForm('edit')} />
          {/* Sales comes here for the people; Marketing for the numbers. */}
          {!followUps && <QrNumbers key={`n${c.id}`} id={c.id} />}
          <QrPeople key={`p${c.id}`} id={c.id} orderHref={orderHref} followUps={followUps} />
          {followUps && <QrNumbers key={`n${c.id}`} id={c.id} />}
          <QrDownload key={`q${c.id}`} slug={c.slug} sources={sources} />
        </>
      )}
      <Rules rules={rules} />
    </div>
  );
}

function Header({ c, canEdit, onEdit }: { c: QrCampaign; canEdit: boolean; onEdit: () => void }) {
  const qc = useQueryClient();
  const move = useMutation({
    mutationFn: (status: QrStatus) => apiClient.patch(`/staff/qr-campaigns/${c.id}`, { status }),
    onSuccess: (_res, status) => {
      showActionMessage({ id: `qr:${c.id}`, title: `${c.name}: ${MOVED[status][0]}`, detail: MOVED[status][1] });
      return qc.invalidateQueries({ queryKey: staffKeys.qrCampaigns() });
    },
  });
  const s = STATUS[c.status];
  const ended = c.status === 'live' && !!c.endsAt && new Date(c.endsAt) < new Date();
  return (
    <section aria-label="Campaign" className={box}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-gray-900">
            {c.name} <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${ended ? STATUS.draft.cls : s.cls}`}>{ended ? 'Ended' : s.label}</span>
          </p>
          <p className="text-sm text-gray-600">
            {c.startsAt ? `From ${formatDateIST(c.startsAt)} ` : ''}{c.endsAt ? `until ${formatDateIST(c.endsAt)}` : 'No last day set'} · up to {c.maxCoupons.toLocaleString('en-IN')} coupons
            {c.destination ? ` · QR opens ${c.destination}` : ''}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={onEdit}>Change</button>
            {MOVES[c.status].map((m) => (
              <button key={m.to} type="button" disabled={move.isPending} className={m.to === 'live' ? primary : m.to === 'off' ? `${btn} text-red-700` : btn}
                onClick={() => { if (window.confirm(m.ask)) move.mutate(m.to); }}>{m.label}</button>
            ))}
          </div>
        )}
      </div>
      {move.isError && <p role="alert" className="mt-3 text-sm text-red-700">{errorMessage(move.error, 'Could not change it. Please try again.')}</p>}
    </section>
  );
}

/** What a band gives at its very top, which is the least the next band can give. */
const topOf = (b: QrBand) => ((b.below ?? 0) * b.percent) / 100;
const PHONE_RULE = { campaign: 'One per phone number in each campaign.', ever: 'One per phone number, ever.', any: '' };

function Rules({ rules: r }: { rules: QrRules }) {
  return (
    <details className={box}>
      <summary className="cursor-pointer text-sm font-semibold text-gray-900">How the discount works (staff only, never tell customers the rate)</summary>
      <ul className="mt-3 space-y-1 text-sm text-gray-700">
        {r.bands.map((b, i) => (
          <li key={b.id}>{rupees(b.from)} to {rupees(b.below ? b.below - 1 : r.topOrder)}: {b.percent}% of the order{i > 0 ? `, but never less than ${rupees(topOf(r.bands[i - 1]))}` : ''}</li>
        ))}
        <li>No order gets more than {rupees(r.highestDiscount)}. A bigger order never gets a smaller discount.</li>
      </ul>
      <p className="mt-3 text-sm text-gray-700">
        One use, until the end of the last day (at least 24 hours), on goods of {rupees(r.minOrder)} or more, only on the account with the same confirmed email.
        One coupon per email, ever, across all campaigns. {PHONE_RULE[r.phoneRule]} Not combined with other coupons or ROAV points, and not for business accounts.
      </p>
    </details>
  );
}
