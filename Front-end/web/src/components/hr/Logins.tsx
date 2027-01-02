'use client';

/** Logins: everyone who can sign in to the Staff Panel or the apps, and what they are. */
import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { formatDateIST } from '@/lib/datetime';
import type { LoginRow } from '@/lib/hr/types';
import { STAFF_TEAM_OPTIONS } from '@/lib/staffTeams';
import { OneTimePassword, type Credentials } from '@/components/staff/OneTimePassword';
import LoginManager from './LoginManager';
import StatusChip, { type ChipTone } from './StatusChip';
import { HrEmpty, HrErrorState, HrLoading, HrPageHeader, hrBtnGhost, hrCard, hrField, hrTable, hrTd, hrTh } from './HrStates';

const STATUS: Record<LoginRow['status'], { label: string; tone: ChipTone }> = {
  active: { label: 'Can sign in', tone: 'ok' }, paused: { label: 'Paused', tone: 'warn' }, removed: { label: 'No access', tone: 'muted' },
};
/** "Operations · Member"; a label that already names the team ("GTM head") stands alone. */
const roleText = (l: LoginRow) => {
  if (l.role === 'admin') return 'Admin';
  const label = l.roleLabel || (l.isHead ? 'Head' : 'Member');
  return l.teamLabel && !label.startsWith(l.teamLabel) ? `${l.teamLabel} · ${label}` : label;
};

/** Every word must appear in the name, login, email, mobile or employee code. */
export function filterLogins(rows: LoginRow[], { q, team }: { q: string; team: string }): LoginRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((l) => {
    if (team === 'admin' ? l.role !== 'admin' : team && (l.role === 'admin' || l.team !== team)) return false;
    const hay = [l.name, l.username, l.email, l.phone, l.employee?.employeeCode].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export default function Logins() {
  const byAdmin = useAuth().user?.role === 'admin';
  const qc = useQueryClient();
  // /hr/logins?id=…: a link from someone's page opens them here.
  const [open, setOpen] = useState<string | null>(useSearchParams()?.get('id') || null);
  const [state, setState] = useState<'current' | 'removed'>('current');
  const [q, setQ] = useState('');
  const [team, setTeam] = useState('');
  const [notice, setNotice] = useState('');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const list = useQuery({ queryKey: hrKeys.staffLogins(state), queryFn: () => hrApi.staffLogins(state), retry: false });
  const all = list.data?.logins ?? [];
  const filtered = filterLogins(all, { q, team });
  // The person a link opened stays in view, first.
  const opened = all.find((l) => l.id === open);
  const rows = opened ? [opened, ...filtered.filter((l) => l.id !== open)] : filtered;

  const done = (message: string) => {
    setNotice(message);
    qc.invalidateQueries({ queryKey: [...hrKeys.all, 'logins'] });
    qc.invalidateQueries({ queryKey: hrKeys.employees() });
  };

  return (
    <div className="max-w-6xl">
      <HrPageHeader
        title="Logins"
        sub="Who can sign in to the Staff Panel and the apps. Every change is kept in HR history."
        actions={<Link href="/hr/employees" className={hrBtnGhost}>Add a login from the employee&rsquo;s page</Link>}
      />
      {notice && <p role="status" className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {credentials && <div className="mb-3"><OneTimePassword credentials={credentials} onHide={() => setCredentials(null)} /></div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Which logins" className="flex gap-2">
          {([['current', 'Has access'], ['removed', 'Access removed']] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={state === key} onClick={() => { setState(key); setOpen(null); }}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${state === key ? 'bg-emerald-700 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-300'}`}>
              {label}
            </button>
          ))}
        </div>
        <input aria-label="Search logins" placeholder="Name, username, mobile or code" className={`${hrField} w-64`} value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Team" className={`${hrField} w-auto`} value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">Everyone</option><option value="admin">Admins</option>
          {STAFF_TEAM_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </div>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !rows.length ? (
        <HrEmpty title={all.length ? 'Nobody matches' : 'Nobody here'} />
      ) : (
        <div className={`${hrCard} relative overflow-x-auto`}>
          <table className={hrTable}>
            <thead><tr><th className={hrTh}>Person</th><th className={hrTh}>Signs in with</th><th className={hrTh}>Role</th><th className={hrTh}>Last sign-in</th><th className={hrTh}>Status</th><th className={hrTh}><span className="sr-only">Manage</span></th></tr></thead>
            <tbody>
              {rows.map((l) => (
                <Row key={l.id} login={l} open={open === l.id} onToggle={() => { setOpen(open === l.id ? null : l.id); setNotice(''); }}>
                  <LoginManager key={`${l.status}:${l.role}:${l.team}`} login={l} byAdmin={byAdmin} onDone={done} onPassword={setCredentials} />
                </Row>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({ login: l, open, onToggle, children }: { login: LoginRow; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const s = STATUS[l.status];
  return (
    <>
      <tr>
        <td className={hrTd}>
          <p className="font-medium text-gray-900">{l.name}{l.isSelf && ' (you)'}</p>
          {l.employee
            ? <Link href={`/hr/employees/${l.employee.id}`} className="text-xs text-emerald-700 underline">{l.employee.employeeCode}</Link>
            : <span className="text-xs text-gray-500">No employee record</span>}
        </td>
        <td className={hrTd}>{l.companyAccount ? <span className="font-mono">{l.username}</span> : l.email}</td>
        <td className={hrTd}>{roleText(l)}</td>
        <td className={hrTd}>{l.lastLoginAt ? formatDateIST(l.lastLoginAt) : 'Not yet'}</td>
        <td className={hrTd}><StatusChip tone={s.tone}>{s.label}</StatusChip></td>
        <td className={`${hrTd} text-right`}>
          <button type="button" className={hrBtnGhost} aria-expanded={open} aria-label={`Manage ${l.name}`} onClick={onToggle}>{open ? 'Close' : 'Manage'}</button>
        </td>
      </tr>
      {open && <tr><td colSpan={6} className={`${hrTd} bg-white`}>{children}</td></tr>}
    </>
  );
}
