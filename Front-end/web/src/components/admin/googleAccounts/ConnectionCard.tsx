'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { formatDateTimeIST } from '@/lib/datetime';
import { STAFF_TEAM_LABELS } from '@/lib/staffTeams';
import AccessForm from './AccessForm';
import { goToGoogle } from './goToGoogle';
import { errorText, type ConnectionStatus, type GoogleConnection, type StaffPick } from './types';

const STATUS: Record<ConnectionStatus, { label: string; tone: string }> = {
  off: { label: 'Not connected', tone: 'bg-gray-100 text-gray-700' },
  connected: { label: 'Connected', tone: 'bg-green-100 text-green-800' },
  broken: { label: 'Needs connecting again', tone: 'bg-red-100 text-red-800' },
};
const names = (list: { name: string }[]) => list.map((p) => p.name).join(', ');
const quiet = 'rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50';

export default function ConnectionCard({ connection: c, staff, ready, onChanged }: { connection: GoogleConnection; staff: StaffPick[]; ready: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const path = `/google-connections/${encodeURIComponent(c.id)}`;

  const connect = useMutation({ mutationFn: () => apiClient.post<{ url: string }>(`${path}/connect`, {}), onSuccess: (r) => goToGoogle(r.url) });
  const disconnect = useMutation({
    mutationFn: () => apiClient.post<{ cancelledAtGoogle: boolean }>(`${path}/disconnect`, {}),
    onSuccess: (r) => {
      setNote(r.cancelledAtGoogle ? '' : 'Disconnected here. Google could not be told, so also remove our app in that Google account, under Security.');
      onChanged();
    },
  });
  const remove = useMutation({ mutationFn: () => apiClient.delete(path), onSuccess: onChanged });
  const busy = connect.isPending || connect.isSuccess || disconnect.isPending || remove.isPending;
  const error = connect.error || disconnect.error || remove.error;

  const who = [c.teams.map((t) => STAFF_TEAM_LABELS[t]).join(', '), names(c.allow)].filter(Boolean).join(', ');
  return (
    <li className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-all font-medium text-gray-900">{c.account}</h2>
          <p className="text-sm text-gray-600">{c.serviceLabel}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS[c.status].tone}`}>{STATUS[c.status].label}</span>
      </div>
      <dl className="space-y-1 text-sm text-gray-700">
        <div><dt className="inline font-medium">Who may use it: </dt><dd className="inline">{who ? `${who} and admins` : 'Admins only'}</dd></div>
        {c.deny.length > 0 && <div><dt className="inline font-medium">Never: </dt><dd className="inline">{names(c.deny)}</dd></div>}
        {c.status !== 'off' && c.connectedAt && <div><dt className="inline font-medium">Connected by: </dt><dd className="inline">{c.connectedByName}, {formatDateTimeIST(c.connectedAt)}</dd></div>}
        {c.status !== 'off' && c.lastOkAt && <div><dt className="inline font-medium">Last worked: </dt><dd className="inline">{formatDateTimeIST(c.lastOkAt)}</dd></div>}
      </dl>
      {error && <p role="alert" className="text-sm text-red-700">{errorText(error)}</p>}
      {note && <p role="status" className="text-sm text-amber-800">{note}</p>}
      {editing ? <AccessForm key={c.rev} connection={c} staff={staff} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged(); }} /> : (
        <div className="flex flex-wrap gap-2">
          {c.status !== 'connected' && <button type="button" disabled={busy || !ready} onClick={() => connect.mutate()} className="rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">{c.status === 'broken' ? 'Connect again' : 'Connect'}</button>}
          <button type="button" disabled={busy} onClick={() => setEditing(true)} className={quiet}>Change who may use it</button>
          {c.status !== 'off' && <button type="button" disabled={busy} className={quiet} onClick={() => { if (window.confirm(`Disconnect ${c.account}? Staff stop using it at once. You can connect it again later.`)) disconnect.mutate(); }}>Disconnect</button>}
          {c.status === 'off' && <button type="button" disabled={busy} className={quiet} onClick={() => { if (window.confirm(`Take ${c.account} off this list? The email itself is not touched.`)) remove.mutate(); }}>Remove from list</button>}
        </div>
      )}
    </li>
  );
}
