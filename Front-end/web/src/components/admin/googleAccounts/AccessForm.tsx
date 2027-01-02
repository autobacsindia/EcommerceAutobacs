'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { X } from 'lucide-react';
import apiClient from '@/lib/api';
import { STAFF_TEAM_LABELS, type StaffTeam } from '@/lib/staffTeams';
import TeamBoxes from './TeamBoxes';
import { errorText, type GoogleConnection, type Person, type StaffPick } from './types';

/** Who may use one account: whole teams, extra people, and people who may not. */
export default function AccessForm({ connection: c, staff, onDone, onClose }: { connection: GoogleConnection; staff: StaffPick[]; onDone: () => void; onClose: () => void }) {
  const [teams, setTeams] = useState<StaffTeam[]>(c.teams);
  const [allow, setAllow] = useState<Person[]>(c.allow);
  const [deny, setDeny] = useState<Person[]>(c.deny);
  const ids = (list: Person[]) => list.map((p) => p.id);
  const save = useMutation({
    mutationFn: () => apiClient.patch(`/google-connections/${encodeURIComponent(c.id)}`, { rev: c.rev, teams, allow: ids(allow), deny: ids(deny) }),
    onSuccess: onDone,
  });
  const taken = new Set([...ids(allow), ...ids(deny)]);
  const free = staff.filter((s) => !taken.has(s.id));

  return (
    <form className="space-y-4 border-t border-gray-200 pt-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <TeamBoxes value={teams} onChange={setTeams} />
      <People label="Also these people" hint="For someone outside those teams." value={allow} onChange={setAllow} choices={free} />
      <People label="Never these people" hint="They cannot use it, even if their team can." value={deny} onChange={setDeny} choices={free} />
      {save.error && <p role="alert" className="text-sm text-red-700">{errorText(save.error)}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onClose} className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">Cancel</button>
      </div>
    </form>
  );
}

function People({ label, hint, value, onChange, choices }: { label: string; hint: string; value: Person[]; onChange: (v: Person[]) => void; choices: StaffPick[] }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-900">
        {label}
        <span className="block font-normal text-gray-500">{hint}</span>
        <select value="" onChange={(e) => { const p = choices.find((s) => s.id === e.target.value); if (p) onChange([...value, { id: p.id, name: p.name }]); }}
          className="mt-1 w-full max-w-sm rounded-md border border-gray-300 bg-white px-2 py-2 text-sm font-normal text-gray-900">
          <option value="">Add a person</option>
          {choices.map((s) => <option key={s.id} value={s.id}>{s.name} ({STAFF_TEAM_LABELS[s.team] ?? 'No team'})</option>)}
        </select>
      </label>
      {value.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {value.map((p) => (
            <li key={p.id} className="flex items-center gap-1 rounded-full bg-gray-100 py-1 pl-3 pr-1 text-sm text-gray-800">
              {p.name}
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(value.filter((x) => x.id !== p.id))} className="rounded-full p-1 hover:bg-gray-200"><X className="h-3.5 w-3.5" aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
