'use client';

import type { LoginPlace } from '@/lib/hr/types';
import { STAFF_TEAM_OPTIONS } from '@/lib/staffTeams';
import { hrInput } from './HrStates';

const GTM_ROLES = [
  { value: 'lead', label: 'GTM lead' },
  { value: 'executive', label: 'GTM executive' },
  { value: 'support', label: 'Customer support' },
];

/** The body the server takes: a GTM role only for a GTM member who is not the head. */
export const placeBody = (p: LoginPlace): LoginPlace => ({
  team: p.team, isHead: p.isHead, ...(p.team === 'sales' && !p.isHead ? { subRole: p.subRole || 'lead' } : {}),
});

/** Team, head or member, and the GTM role: together they decide what someone can open. */
export default function PlaceFields({ value, onChange, disabled }: { value: LoginPlace; onChange: (v: LoginPlace) => void; disabled?: boolean }) {
  return (
    <>
      <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Team</span>
        <select className={hrInput} value={value.team} disabled={disabled} onChange={(e) => onChange({ ...value, team: e.target.value })}>
          <option value="">Choose a team</option>
          {STAFF_TEAM_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </label>
      {value.team === 'sales' && !value.isHead && (
        <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">GTM role</span>
          <select className={hrInput} value={value.subRole || 'lead'} disabled={disabled} onChange={(e) => onChange({ ...value, subRole: e.target.value })}>
            {GTM_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
      )}
      <label className="flex items-center gap-2 self-end py-2 text-sm text-gray-800">
        <input type="checkbox" checked={value.isHead} disabled={disabled} onChange={(e) => onChange({ ...value, isHead: e.target.checked })} />
        Team head
      </label>
    </>
  );
}
