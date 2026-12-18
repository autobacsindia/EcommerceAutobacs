'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { LeadCard, type People, type TeamLead, type You } from '@/components/staff/leads/TeamLeadsList';
import MetaLeadCard from '@/components/staff/leads/MetaLeadCard';
import MetaLeadPanel from '@/components/staff/leads/MetaLeadPanel';
import type { MetaLead, MetaLeadPage, MetaLeadPeople } from '@/components/staff/leads/metaLeadTypes';
import { KIND_BADGE, type InboxRow } from './inboxTypes';

/*
  The right side of the inbox for a website / partner / Meta lead. It shows the SAME card
  the Website leads and Meta leads screens show — take the lead, record the result, next
  follow-up date, notes, hand over, call, the WhatsApp chat and call history — fetched by
  id from the same list endpoint, so the server's rules and the card's behaviour are the
  ones those screens already have. The query keys sit under the leads / Meta leads
  prefixes on purpose: the cards patch and refresh those caches after every change.
*/

function Header({ row, onBack }: { row: InboxRow; onBack: () => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-3">
      <button type="button" onClick={onBack} aria-label="Back to the list" className="rounded-full p-1 hover:bg-gray-100 lg:hidden"><ArrowLeft className="h-5 w-5" /></button>
      <div className="min-w-0">
        <p className="truncate font-semibold text-gray-900">{row.name}</p>
        <p className="truncate text-xs text-gray-500">{KIND_BADGE[row.kind].label}{row.owner ? ` · ${row.owner.mine ? 'Yours' : row.owner.name}` : ' · Nobody has it yet'}</p>
      </div>
    </div>
  );
}

function Shell({ row, onBack, children }: { row: InboxRow; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F8F7]">
      <Header row={row} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  );
}

const Gone = () => <p className="rounded-lg bg-white p-4 text-sm text-gray-600">This lead is no longer on the list. It may have been closed or merged.</p>;

type LeadPage = { leads: TeamLead[]; nextCursor: string | null; you: You };

export function WebsiteLeadPane({ row, onBack }: { row: InboxRow; onBack: () => void }) {
  const one = useInfiniteQuery({
    queryKey: staffKeys.leadList({ id: row.id }),
    queryFn: () => apiClient.get<LeadPage>(`/staff/leads?${new URLSearchParams({ id: row.id })}`),
    initialPageParam: '',
    getNextPageParam: () => undefined,
  });
  const people = useQuery({
    queryKey: staffKeys.leadPeople(),
    queryFn: () => apiClient.get<People>('/staff/leads/people'),
    staleTime: 5 * 60_000,
  });
  const lead = one.data?.pages[0]?.leads[0];
  const you = one.data?.pages[0]?.you;
  return (
    <Shell row={row} onBack={onBack}>
      {one.isPending && <p className="text-sm text-gray-500">Loading…</p>}
      {one.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(one.error, 'Could not load this lead.')}</p>}
      {one.isSuccess && !lead && <Gone />}
      {lead && you && <ul><LeadCard lead={lead} you={you} sellers={people.data?.sellers} focus /></ul>}
    </Shell>
  );
}

export function MetaLeadPane({ row, onBack }: { row: InboxRow; onBack: () => void }) {
  const [details, setDetails] = useState<MetaLead | null>(null);
  const one = useInfiniteQuery({
    queryKey: staffKeys.metaLeadList({ id: row.id }),
    queryFn: () => apiClient.get<MetaLeadPage>(`/staff/meta-leads?${new URLSearchParams({ id: row.id })}`),
    initialPageParam: '',
    getNextPageParam: () => undefined,
  });
  const people = useQuery({
    queryKey: staffKeys.metaLeadPeople(),
    queryFn: () => apiClient.get<MetaLeadPeople>('/staff/meta-leads/people'),
    staleTime: 60_000,
  });
  const lead = one.data?.pages[0]?.leads[0];
  const you = one.data?.pages[0]?.you;
  return (
    <Shell row={row} onBack={onBack}>
      {one.isPending && <p className="text-sm text-gray-500">Loading…</p>}
      {one.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(one.error, 'Could not load this lead.')}</p>}
      {one.isSuccess && !lead && <Gone />}
      {lead && you && <ul><MetaLeadCard lead={lead} you={you} members={people.data?.members} onDetails={() => setDetails(lead)} /></ul>}
      {details && <MetaLeadPanel key={details.id} lead={details} onClose={() => setDetails(null)} />}
    </Shell>
  );
}
