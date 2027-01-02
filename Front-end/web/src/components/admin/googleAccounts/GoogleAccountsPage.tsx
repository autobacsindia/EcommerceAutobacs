'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import apiClient from '@/lib/api';
import { adminKeys } from '@/hooks/queries/keys';
import AddAccount from './AddAccount';
import ConnectionCard from './ConnectionCard';
import { errorText, type Overview } from './types';

const KEY = adminKeys.resource('google-accounts');

/**
 * Department Google accounts. An admin signs in to each once; staff never see a Google password
 * and only use what their team, or their name, is given here. The server decides every time.
 */
export default function GoogleAccountsPage() {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => apiClient.get<Overview>('/google-connections') });
  const reload = () => client.invalidateQueries({ queryKey: KEY });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Google accounts</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-600">Connect a department&apos;s company email once, then choose which staff may use its Google Calendar and Meet from our system. Nobody can read its emails here.</p>
        </div>
        {data && !adding && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800">
            <Plus className="h-4 w-4" aria-hidden /> Add an account
          </button>
        )}
      </div>

      {isPending && <p role="status" className="text-sm text-gray-500">Loading…</p>}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {errorText(error)} <button type="button" onClick={() => refetch()} className="font-medium underline">Try again</button>
        </div>
      )}
      {data && (
        <>
          {!data.ready && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Google is not set up on the server yet, so nothing can be connected. You can already list the accounts and choose who may use them.</p>}
          {!data.staffOn && <p className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">Switched off for staff. Only admins can use these accounts until “Google services” is turned on in Feature switches.</p>}
          {adding && <AddAccount domain={data.domain} services={data.services} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
          {data.connections.length === 0 && !adding && <p className="text-sm text-gray-600">No accounts yet. Add sales@{data.domain} first to try it out.</p>}
          <ul className="space-y-3">
            {data.connections.map((c) => <ConnectionCard key={c.id} connection={c} staff={data.staff} ready={data.ready} onChanged={reload} />)}
          </ul>
        </>
      )}
    </div>
  );
}
