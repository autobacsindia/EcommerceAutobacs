'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import type { StaffTeam } from '@/lib/staffTeams';
import TeamBoxes from './TeamBoxes';
import { errorText, type Overview } from './types';

/** Puts an account on the list. Nothing is connected until the admin presses Connect. */
export default function AddAccount({ domain, services, onDone, onClose }: Pick<Overview, 'domain' | 'services'> & { onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [service, setService] = useState(services[0]?.key ?? '');
  const [teams, setTeams] = useState<StaffTeam[]>([]);
  const add = useMutation({
    mutationFn: () => apiClient.post('/google-connections', { account: name.includes('@') ? name.trim() : `${name.trim()}@${domain}`, service, teams }),
    onSuccess: onDone,
  });
  return (
    <form className="space-y-4 rounded-lg border border-gray-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
      <label className="block text-sm font-medium text-gray-900">
        Company email
        <span className="mt-1 flex max-w-sm items-center rounded-md border border-gray-300 bg-white">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="sales" autoComplete="off" autoCapitalize="none" spellCheck={false} className="w-full min-w-0 rounded-md px-2 py-2 font-normal" />
          {!name.includes('@') && <span className="shrink-0 pr-2 font-normal text-gray-500">@{domain}</span>}
        </span>
      </label>
      {services.length > 1 && (
        <label className="block text-sm font-medium text-gray-900">
          Service
          <select value={service} onChange={(e) => setService(e.target.value)} className="mt-1 block w-full max-w-sm rounded-md border border-gray-300 bg-white px-2 py-2 font-normal">
            {services.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      )}
      <TeamBoxes value={teams} onChange={setTeams} />
      {add.error && <p role="alert" className="text-sm text-red-700">{errorText(add.error)}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={add.isPending} className="rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">{add.isPending ? 'Adding…' : 'Add to the list'}</button>
        <button type="button" onClick={onClose} className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
      </div>
    </form>
  );
}
