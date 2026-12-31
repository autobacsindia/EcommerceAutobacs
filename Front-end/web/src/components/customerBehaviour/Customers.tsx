'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { formatDateTimeIST } from '@/lib/datetime';
import { ListSelect } from '@/components/panel/ListControls';
import { Card, Table } from './parts';
import type { Customer } from './types';
import { num, problemName, TYPES } from './words';

const KINDS = (['payment_left', 'checkout_left', 'login_left', 'cart_left'] as const).map((value) => ({ value, label: TYPES[value].name }));

/** Sales already gets these from the cart and payment follow-ups; this only shows where each stands. */
function leadText({ lead }: Customer): string {
  if (!lead) return 'Not in Leads yet';
  if (lead.status === 'won') return 'Marked as won';
  if (lead.status === 'lost') return 'Marked as lost';
  return lead.taken ? 'Someone in GTM has it' : 'In Leads, nobody has picked it yet';
}

/** Named customers who did not finish. Only the admin and the marketing head get an answer from the API. */
export default function Customers() {
  const [type, setType] = useState('');
  const { data, error, isLoading } = useQuery({
    queryKey: ['journey-customers', type],
    queryFn: () => apiClient.get<{ data: { customers: Customer[] } }>(`/journey/customers${type ? `?type=${type}` : ''}`).then((r) => r.data.customers),
    staleTime: 60_000,
    retry: 1,
  });
  return (
    <Card title="Customers who may need a follow-up"
      hint="Last 30 days. Only customers who agreed to be remembered and logged in, had something in the cart, and have not paid since. Phone numbers are in Leads. Nobody is assigned: GTM picks its own leads.">
      <ListSelect label="Where they stopped" value={type} onChange={setType} options={KINDS} allLabel="Wherever they stopped" />
      <div className="mt-3">
        {isLoading && <p role="status" className="text-sm text-gray-500">Loading…</p>}
        {error && <p role="alert" className="text-sm text-red-700">Could not load the customers.</p>}
        {data && <Table rows={data} rowKey={(c) => c.id} empty="No customers to follow up." columns={[
          { head: 'Customer', cell: (c) => <><span className="font-medium text-gray-900">{c.name || 'No name'}</span><span className="block text-[13px] text-gray-600">{num(c.visits)} {c.visits === 1 ? 'visit' : 'visits'}, last {formatDateTimeIST(c.last)}</span></> },
          { head: 'Stopped at', cell: (c) => <>{TYPES[c.type].name}{[...new Set(c.problems.map((p) => problemName(p.kind, p.code)))].map((text) => <span key={text} className="block text-[13px] text-gray-600">{text}</span>)}</> },
          { head: 'Left in the cart', cell: (c) => c.products.join(', ') || '–' },
          { head: 'Follow-up', cell: leadText },
        ]} />}
      </div>
    </Card>
  );
}
