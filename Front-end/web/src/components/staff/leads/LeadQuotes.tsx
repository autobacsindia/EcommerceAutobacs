'use client';

import { useContext } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { FilePlus2, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import AuthContext from '@/context/AuthContext';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { QUOTATION_STATUS } from '@/components/staff/sales/QuotationDetail';
import { errorMessage, rupees, type Quotation, type QuoteLeadKind } from '@/components/staff/sales/types';

/** One of a lead's quotations (GET /staff/sales/leads/:kind/:id/quotations). */
export type LeadQuote = {
  id: string;
  number: string;
  status: Quotation['status'];
  totalAmount: number;
  salesPerson: string | null;
  createdAt: string;
};

/** The new-quotation page, started from this lead. Only ids in the URL: the form reads the details. */
export const makeQuoteHref = (kind: QuoteLeadKind, id: string) =>
  `/team/sales/new?${new URLSearchParams({ leadKind: kind, lead: id })}`;

/**
 * "Make a quote": for the person following up and the GTM head (the server checks
 * again and says why when it refuses).
 */
export function MakeQuoteButton({ kind, leadId }: { kind: QuoteLeadKind; leadId: string }) {
  // GTM support follows up on leads but cannot make quotations (the server's canSell).
  // Optional context (as EntityLink): a card rendered outside the panel shows no button.
  const user = useContext(AuthContext)?.user;
  if (!user?.staff?.canSell) return null;
  return (
    <Link href={makeQuoteHref(kind, leadId)}
      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-50">
      <FilePlus2 className="h-4 w-4" aria-hidden /> Make a quote
    </Link>
  );
}

/** The lead's quotations, newest first: number, status and ₹ total. Read when the history opens. */
export function LeadQuotesList({ kind, leadId }: { kind: QuoteLeadKind; leadId: string }) {
  const q = useQuery({
    queryKey: staffKeys.leadQuotations(kind, leadId),
    queryFn: () => apiClient.get<{ quotations: LeadQuote[] }>(`/staff/sales/leads/${kind}/${encodeURIComponent(leadId)}/quotations`),
    staleTime: 30_000,
  });
  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading quotations…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the quotations.')}</p>;
  const rows = q.data.quotations;
  if (rows.length === 0) return null;
  return (
    <section aria-label="Quotations for this lead" className="mb-3">
      <h4 className="text-sm font-semibold text-gray-900">Quotations</h4>
      <ul className="mt-1 space-y-1">
        {rows.map((r) => {
          const st = QUOTATION_STATUS[r.status];
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Link href={`/team/sales/quotations/${encodeURIComponent(r.id)}`} className="font-medium text-blue-700 hover:underline">{r.number}</Link>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st?.cls ?? 'bg-gray-100 text-gray-700'}`}>{st?.text ?? r.status}</span>
              <span className="font-semibold text-gray-900">{rupees(r.totalAmount)}</span>
              <span className="text-gray-500">· {r.salesPerson ? `${r.salesPerson} · ` : ''}{formatDateTimeIST(r.createdAt)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
