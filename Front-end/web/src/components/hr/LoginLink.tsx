'use client';

/**
 * "App login" card on an employee's page: which staff login this profile uses
 * to sign in to the RV Team app, with Link / Change / Unlink.
 *
 * The server decides everything (active staff only, one login ↔ one profile,
 * CAS on rev); this screen shows its answer and never assumes success.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { KeyRound, Search, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError, hrErrorText } from '@/lib/hr/errors';
import { USERNAME_PATTERN } from '@/lib/staffPassword';
import type { Employee, LoginPlace, StaffLogin } from '@/lib/hr/types';
import { OneTimePassword, type Credentials } from '@/components/staff/OneTimePassword';
import PlaceFields, { placeBody } from './PlaceFields';
import PasswordField from './PasswordField';
import { teamLabel } from './EmployeesList';
import { HrErrorState, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';

const SEARCH_DELAY_MS = 250;

/** How a login is shown: "Vyshnav K · vys@… · Sales". */
export const loginLine = (l: StaffLogin) =>
  [l.username ? `@${l.username}` : l.email, l.role === 'admin' ? 'Admin' : teamLabel(l.team)].filter(Boolean).join(' · ');

function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Search staff logins and pick one. `employee` is the profile being linked (its
 * own login shows as "Linked here"); leave it out when adding a new employee.
 * `anyLogin`: picking a person (their manager), not linking, so a login that
 * already has a profile can be chosen too.
 */
export function LoginPicker({ employee, onPick, onCancel, busy, anyLogin = false }: {
  employee?: Employee; anyLogin?: boolean; onPick: (l: StaffLogin) => void; onCancel: () => void; busy: boolean;
}) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), SEARCH_DELAY_MS);
  const results = useQuery({ queryKey: hrKeys.logins(q), queryFn: () => hrApi.searchLogins(q), retry: false });

  return (
    <div className="space-y-2">
      <label className="relative block">
        <span className="sr-only">Search staff logins</span>
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" aria-hidden="true" />
        <input
          autoFocus
          className={`${hrInput} pl-9`}
          placeholder="Type a name, email or username"
          value={text}
          onChange={(ev) => setText(ev.target.value)}
        />
      </label>
      {results.isPending ? <HrLoading label="Searching…" /> : results.isError ? <HrErrorState error={results.error} onRetry={() => results.refetch()} /> : (
        !results.data.items.length ? <p className="text-sm text-gray-500">No staff login matches. Create one on the employee’s page.</p> : (
          <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
            {results.data.items.map((l) => {
              const takenByOther = !anyLogin && !!l.linkedTo && l.linkedTo.id !== employee?.id;
              const isCurrent = !!employee?.user && l.id === employee.user;
              return (
                <li key={l.id}>
                  <button
                    type="button"
                    disabled={busy || takenByOther || isCurrent}
                    onClick={() => onPick(l)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-gray-900">{l.name}</span>
                      <span className="block truncate text-xs text-gray-500">{loginLine(l)}</span>
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">
                      {isCurrent ? 'Linked here' : takenByOther ? `Used by ${l.linkedTo!.name} (${l.linkedTo!.employeeCode})` : employee ? 'Link' : 'Choose'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      )}
      <button type="button" className={hrBtnGhost} onClick={onCancel} disabled={busy}><X className="h-4 w-4" aria-hidden="true" /> Cancel</button>
    </div>
  );
}

/** Make a login for this person and link it, in one step. */
function NewLogin({ employee, onDone, onCancel }: { employee: Employee; onDone: (e: Employee, c: Credentials) => void; onCancel: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState(employee.phone || '');
  const [place, setPlace] = useState<LoginPlace>({ team: employee.team || '', isHead: false });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => hrApi.createEmployeeLogin(employee.id, { username, password, phone: phone.trim(), ...placeBody(place), rev: employee.rev }),
    onSuccess: ({ employee: updated }) => onDone(updated, { name: employee.name, username, password, reset: false }),
    onError: (err) => setError(hrErrorText(err)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!new RegExp(`^${USERNAME_PATTERN}$`).test(username)) { setError('Username: 3–30 lowercase letters, numbers, dot, dash or underscore.'); return; }
    if (password.length < 8) { setError('The password needs at least 8 characters.'); return; }
    if (!place.team) { setError('Choose a team.'); return; }
    setError(null);
    save.mutate();
  };
  const busy = save.isPending;
  return (
    <form onSubmit={submit} noValidate aria-label="New login" className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Username</span>
          <input className={`${hrInput} font-mono`} value={username} maxLength={30} autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={busy}
            placeholder="sam.sales" onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))} />
        </label>
        <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Mobile number</span>
          <input className={hrInput} value={phone} inputMode="tel" disabled={busy} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <PlaceFields value={place} onChange={setPlace} disabled={busy} />
        <PasswordField label="First password" value={password} onChange={setPassword} disabled={busy} />
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Create login'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function LoginLink({ employee }: { employee: Employee }) {
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readOnly = employee.status === 'exited';

  const current = useQuery({
    queryKey: hrKeys.employeeLogin(employee.id),
    queryFn: () => hrApi.employeeLogin(employee.id),
    enabled: !!employee.user,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (user: string | null) => hrApi.setEmployeeLogin(employee.id, employee.rev, user),
    onSuccess: ({ employee: updated, login }) => {
      setError(null);
      setPicking(false);
      qc.setQueryData(hrKeys.employee(employee.id), { employee: updated });
      qc.setQueryData(hrKeys.employeeLogin(employee.id), { login });
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      qc.invalidateQueries({ queryKey: [...hrKeys.all, 'logins'] });
    },
    onError: (err) => setError(describeHrError(err).message),
  });

  const unlink = () => {
    if (window.confirm(`Unlink this login? ${employee.name} will no longer be able to use the app until a login is linked again.`)) {
      save.mutate(null);
    }
  };

  const login = current.data?.login ?? null;

  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-login">
      <div className="mb-2 flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-gray-500" aria-hidden="true" />
        <h2 id="hr-login" className="font-bold text-gray-900">App login</h2>
      </div>
      <p className="mb-3 text-sm text-gray-500">
        The staff account this person signs in with on the RV Team app.
      </p>

      {credentials && <div className="mb-3"><OneTimePassword credentials={credentials} onHide={() => setCredentials(null)} /></div>}
      {creating ? (
        <NewLogin employee={employee} onCancel={() => setCreating(false)} onDone={(updated, c) => {
          setCreating(false);
          setCredentials(c);
          qc.setQueryData(hrKeys.employee(employee.id), { employee: updated });
          qc.invalidateQueries({ queryKey: hrKeys.employees() });
          qc.invalidateQueries({ queryKey: [...hrKeys.all, 'logins'] });
        }} />
      ) : picking ? (
        <LoginPicker employee={employee} busy={save.isPending} onPick={(l) => save.mutate(l.id)} onCancel={() => { setPicking(false); setError(null); }} />
      ) : !employee.user ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-amber-700">Not linked — they cannot use the app yet.</p>
          {!readOnly && (
            <div className="flex gap-2">
              <button type="button" className={hrBtnPrimary} onClick={() => setCreating(true)}>Create login</button>
              <button type="button" className={hrBtnGhost} onClick={() => setPicking(true)}>Link login</button>
            </div>
          )}
        </div>
      ) : current.isPending ? <HrLoading /> : current.isError ? <HrErrorState error={current.error} onRetry={() => current.refetch()} /> : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium text-gray-900">{login?.name || 'Unknown login'}</p>
            {login && <p className="truncate text-xs text-gray-500">{loginLine(login)}</p>}
            {login && !login.active && <p className="text-xs text-red-700">This login no longer has staff access.</p>}
          </div>
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Link href={`/hr/logins?id=${employee.user}`} className={hrBtnPrimary}>Password and access</Link>
              <button type="button" className={hrBtnGhost} disabled={save.isPending} onClick={() => setPicking(true)}>Change</button>
              <button type="button" className={hrBtnDanger} disabled={save.isPending} onClick={unlink}>Unlink</button>
            </div>
          )}
        </div>
      )}
      {save.isPending && <p className="mt-2 text-xs text-gray-500">Saving…</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
