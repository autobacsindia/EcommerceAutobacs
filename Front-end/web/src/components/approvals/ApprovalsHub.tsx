'use client';

import { Suspense, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { approvalKeys } from '@/hooks/queries/keys';
import { PaymentApprovalsList, SupplierChangeApprovalsList, SupplierCreditApprovalsList } from '@/components/payments/ApprovalsInbox';
import ExtraChargesList from '@/components/payments/extras/ExtraChargesList';
import SalesTypeChecks from '@/components/payments/payLater/SalesTypeChecks';
import { ReturnList } from '@/components/staff/returns/ReturnsBoard';
import WorkQueueList from '@/components/staff/work/WorkQueueList';
import LeaveInbox from '@/components/hr/LeaveInbox';
import OvertimeQueue from '@/components/hr/OvertimeQueue';
import DiscountApprovalsList from './DiscountApprovalsList';
import PriceCorrectionQueue from './PriceCorrectionQueue';

/** One kind of approval, as GET /approvals/summary returns it (services/approvalsHubService.js). */
export interface ApprovalSection {
  key: string;
  group: string;
  label: string;
  hint: string;
  href: string;
  /** null = not counted (the list works it out) or the count failed. */
  count: number | null;
  capped?: boolean;
  oldestAt: string | null;
  failed?: boolean;
}
interface Summary { sections: ApprovalSection[]; total: number }

/** How long the oldest item has waited: "2 hours", "3 days". */
export function waitedFor(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins <= 1 ? 'a minute' : `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour' : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

/**
 * Where each kind is decided inside the tab: the same list component its own page
 * uses, so Approve / Reject go through the same endpoints and server rules. A kind
 * with no embeddable list (its screen is a full page) gets the link instead.
 */
function embedFor(key: string, isAdmin: boolean, focus: string | null): ReactNode | null {
  const orderHref = (id: string) => (isAdmin ? `/admin/orders/${encodeURIComponent(id)}` : `/team/orders/${encodeURIComponent(id)}`);
  switch (key) {
    case 'payments': return <PaymentApprovalsList focus={focus} />;
    case 'supplier_credit': return <SupplierCreditApprovalsList />;
    case 'supplier_changes': return <SupplierChangeApprovalsList />;
    case 'discounts': return <DiscountApprovalsList adminDecides={isAdmin} />;
    case 'extra_charges': return <ExtraChargesList fixedTab="awaiting_accounts" />;
    case 'price_corrections': return <PriceCorrectionQueue />;
    case 'ship_before_payment': return <SalesTypeChecks view="b2b_unpaid" orderHref={orderHref} />;
    case 'sales_type': return <SalesTypeChecks view="check" orderHref={orderHref} />;
    case 'customer_decisions': return <WorkQueueList queue="decisions" />;
    case 'out_of_stock_refunds': return <WorkQueueList queue="refunds" />;
    case 'return_refunds': return <ReturnList queue="refund" showRefund />;
    case 'return_payouts': return <ReturnList queue="payout" showRefund />;
    case 'return_checks': return <ReturnList queue="review" />;
    case 'leave': return <LeaveInbox />;
    case 'overtime': return <OvertimeQueue />;
    default: return null;
  }
}

function CountBadge({ s }: { s: ApprovalSection }) {
  if (s.count === null) return null;
  const busy = s.count > 0;
  return (
    <span className={`rounded-full px-2 py-0.5 text-sm font-semibold ${busy ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-600'}`}>
      {s.count}{s.capped ? '+' : ''}
    </span>
  );
}

function Section({ s, isAdmin, focus }: { s: ApprovalSection; isAdmin: boolean; focus: string | null }) {
  // Open what has work in it (or a linked payment); counted-empty kinds stay folded.
  const [open, setOpen] = useState(s.count === null ? s.key === 'customer_decisions' : s.count > 0 || (s.key === 'payments' && !!focus));
  const embed = embedFor(s.key, isAdmin, focus);
  const waited = s.count ? waitedFor(s.oldestAt) : null;
  const bodyId = `approvals-${s.key}`;
  return (
    <section id={s.key} aria-label={s.label} className="scroll-mt-20 rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronDown className={`h-4 w-4 shrink-0 text-gray-500 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden />
          <span className="font-semibold text-gray-900">{s.label}</span>
          <CountBadge s={s} />
          {waited && <span className="text-xs text-gray-500">oldest waiting {waited}</span>}
          {s.failed && <span className="text-xs text-red-700">could not count</span>}
        </button>
        {/* A kind decided only here has no other page to open. */}
        {!/^\/(admin|team)\/approvals$/.test(s.href) && (
          <Link href={s.href} className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-900">
            Open page <ExternalLink className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </div>
      {open && (
        <div id={bodyId} className="space-y-2 border-t border-gray-100 p-3">
          <p className="text-sm text-gray-500">{s.hint}</p>
          {embed ? <Suspense fallback={<Loader2 className="h-5 w-5 animate-spin text-gray-400" aria-label="Loading" />}>{embed}</Suspense> : (
            <Link href={s.href} className="inline-flex rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
              {s.count ? `Open to decide (${s.count})` : 'Open the list'}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The Approvals tab (owner, 2026-12-12): every approval waiting on the viewer, one
 * section per kind with its count and how long the oldest has waited. The server
 * decides which kinds the viewer gets (the admin: all; the Marketing head: only what
 * they may decide), and every decision goes through that kind's own endpoint.
 */
export default function ApprovalsHub({ isAdmin = false, focus = null }: { isAdmin?: boolean; focus?: string | null }) {
  const q = useQuery({
    queryKey: approvalKeys.summary(),
    queryFn: () => apiClient.get<Summary>('/approvals/summary'),
    // The lists below refresh their own rows; the counts catch up every minute.
    refetchInterval: 60_000,
  });
  const sections = q.data?.sections ?? [];
  const waiting = sections.filter((s) => (s.count ?? 0) > 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-600">
          {q.data ? (q.data.total > 0 ? `${q.data.total} waiting for a decision.` : 'Nothing counted is waiting right now.') : ' '}
        </p>
        <button type="button" onClick={() => q.refetch()} disabled={q.isFetching}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      </div>

      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">Could not load the approvals. Refresh the page to try again.</p>}
      {q.data && sections.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
          There is nothing for you to approve. Approvals you are allowed to decide will show here.
        </p>
      )}

      {waiting.length > 0 && (
        <nav aria-label="Waiting by kind" className="flex flex-wrap gap-2">
          {waiting.map((s) => (
            <a key={s.key} href={`#${s.key}`} className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100">
              {s.label} · {s.count}{s.capped ? '+' : ''}
            </a>
          ))}
        </nav>
      )}

      <div className="space-y-3">
        {sections.map((s) => <Section key={s.key} s={s} isAdmin={isAdmin} focus={focus} />)}
      </div>
    </div>
  );
}
