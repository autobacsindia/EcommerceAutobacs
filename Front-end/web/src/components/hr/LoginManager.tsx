'use client';

/**
 * Everything HR or an Admin can do to one login. The server decides who may
 * (services/staffAuthority.js); `canManage` and `isSelf` only hide buttons that
 * would be refused. Nothing changes on screen until the server has answered.
 */
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrErrorText } from '@/lib/hr/errors';
import { USERNAME_PATTERN } from '@/lib/staffPassword';
import type { LoginPlace, LoginRow } from '@/lib/hr/types';
import type { Credentials } from '@/components/staff/OneTimePassword';
import PlaceFields, { placeBody } from './PlaceFields';
import PasswordField from './PasswordField';
import { hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrInput } from './HrStates';

type Act = 'edit' | 'password' | 'pause' | 'resume' | 'sign-out' | 'deactivate' | 'restore' | 'make-admin' | 'remove-admin';

const TEXT: Record<Act, { label: string; about: string; save: string; done: string; danger?: boolean }> = {
  edit: { label: 'Edit', about: 'A new team, role or username signs them out. They sign in again with the new access.', save: 'Save changes', done: 'saved.' },
  password: { label: 'New password', about: 'The old password stops working at once and they are signed out everywhere.', save: 'Save password', done: 'has a new password.' },
  pause: { label: 'Pause', about: 'They are signed out and cannot sign in until you switch the login on again. Their team, work and records stay.', save: 'Pause login', done: 'is paused.' },
  resume: { label: 'Switch on again', about: 'They can sign in again with the same username and password.', save: 'Switch on', done: 'can sign in again.' },
  'sign-out': { label: 'Sign out everywhere', about: 'Every phone and browser is signed out. They can sign in again with the same password.', save: 'Sign out', done: 'is signed out everywhere.' },
  deactivate: { label: 'Remove access', about: 'They are signed out and can no longer sign in. Attendance, leave, payslips and past work all stay. You can give access back later.', save: 'Remove access', done: 'no longer has access. Their records are kept.', danger: true },
  restore: { label: 'Give access back', about: 'They come back to the same account, with their history.', save: 'Give access back', done: 'has access again.' },
  'make-admin': { label: 'Make Admin', about: 'An Admin can open and change everything: orders, money, salaries and every login. They leave their team, and need not clock in.', save: 'Make Admin', done: 'is now an Admin.', danger: true },
  'remove-admin': { label: 'Take away Admin', about: 'They go to the team you choose and are signed out. From tomorrow they clock in like everyone else.', save: 'Take away Admin', done: 'is no longer an Admin.', danger: true },
};

/** The buttons this login gets, in the order they are used. */
export function actionsFor(l: LoginRow, byAdmin: boolean): Act[] {
  if (!l.canManage) return [];
  if (l.isSelf) return ['edit'];
  if (l.status === 'removed') return ['restore'];
  return [
    'edit',
    ...(l.companyAccount ? ['password' as const] : []),
    l.status === 'paused' ? 'resume' : 'pause',
    'sign-out',
    ...(l.role === 'admin' ? ['remove-admin' as const] : [...(byAdmin ? ['make-admin' as const] : []), 'deactivate' as const]),
  ];
}

export default function LoginManager({ login: l, byAdmin, onDone, onPassword }: {
  login: LoginRow; byAdmin: boolean; onDone: (message: string) => void; onPassword: (c: Credentials) => void;
}) {
  const [act, setAct] = useState<Act | null>(null);
  const acts = actionsFor(l, byAdmin);
  if (!l.canManage) return <p className="text-sm text-gray-500">Only an Admin can change an Admin&rsquo;s login.</p>;
  return (
    <div className="space-y-3">
      {l.isSelf && <p className="text-sm text-gray-500">This is your own login. You can change your name and mobile here; another Admin or HR changes your access.</p>}
      <div className="flex flex-wrap gap-2">
        {acts.map((a) => (
          <button key={a} type="button" aria-pressed={act === a} className={TEXT[a].danger ? hrBtnDanger : hrBtnGhost} onClick={() => setAct(act === a ? null : a)}>
            {TEXT[a].label}
          </button>
        ))}
      </div>
      {act && (
        <ActForm
          key={act} login={l} act={act} onCancel={() => setAct(null)}
          onDone={(password) => {
            setAct(null);
            if (password) onPassword({ name: l.name, username: l.username || '', password, reset: true });
            onDone(`${l.name} ${TEXT[act].done}`);
          }}
        />
      )}
    </div>
  );
}

function ActForm({ login: l, act, onDone, onCancel }: { login: LoginRow; act: Act; onDone: (password?: string) => void; onCancel: () => void }) {
  const t = TEXT[act];
  const [place, setPlace] = useState<LoginPlace>({ team: l.team || '', isHead: l.role === 'staff' && l.isHead, subRole: l.subRole || 'lead' });
  const [who, setWho] = useState({ name: l.name, phone: l.phone || '', username: l.username || '' });
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const asksPlace = act === 'restore' || act === 'remove-admin' || (act === 'edit' && l.role === 'staff' && !l.isSelf);
  const asksPassword = act === 'password' || (act === 'restore' && l.companyAccount);
  const needsReason = act === 'deactivate' || act === 'make-admin' || act === 'remove-admin';

  const save = useMutation({
    mutationFn: async () => {
      const why = reason.trim();
      if (act === 'edit') {
        return hrApi.editLogin(l.id, {
          name: who.name.trim(), phone: who.phone.trim(),
          ...(l.companyAccount && !l.isSelf ? { username: who.username.trim().toLowerCase() } : {}),
          ...(asksPlace ? placeBody(place) : {}),
        });
      }
      if (act === 'password') return hrApi.setPassword(l.id, password);
      if (act === 'restore' || act === 'remove-admin') {
        return hrApi.placeLogin(l.id, act, { ...placeBody(place), ...(asksPassword ? { password } : {}), reason: why });
      }
      return hrApi.loginAction(l.id, act, why);
    },
    onSuccess: () => onDone(asksPassword ? password : undefined),
    onError: (err) => setError(hrErrorText(err)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (asksPlace && !place.team) { setError('Choose a team.'); return; }
    if (asksPassword && password.length < 8) { setError('The password needs at least 8 characters.'); return; }
    if (needsReason && reason.trim().length < 3) { setError('Say why. It is kept in the history.'); return; }
    setError(null);
    save.mutate();
  };
  const busy = save.isPending;
  return (
    <form onSubmit={submit} aria-label={`${t.label}: ${l.name}`} className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
      <p className="text-sm text-gray-700">{t.about}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {act === 'edit' && (
          <>
            <Text label="Full name" value={who.name} onChange={(name) => setWho({ ...who, name })} disabled={busy} required minLength={2} maxLength={100} />
            <Text label="Mobile number" value={who.phone} onChange={(phone) => setWho({ ...who, phone })} disabled={busy} required inputMode="tel" />
            {l.companyAccount && !l.isSelf && (
              <Text label="Username" value={who.username} onChange={(username) => setWho({ ...who, username })} disabled={busy} required pattern={USERNAME_PATTERN} title="3–30 characters: lowercase letters, numbers, dot, dash or underscore" />
            )}
          </>
        )}
        {asksPlace && <PlaceFields value={place} onChange={setPlace} disabled={busy} />}
        {asksPassword && <PasswordField value={password} onChange={setPassword} disabled={busy} />}
        {act !== 'edit' && act !== 'password' && (
          <Text label={needsReason ? 'Why' : 'Why (optional)'} value={reason} onChange={setReason} disabled={busy} maxLength={500} />
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : t.save}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Text({ label, value, onChange, ...rest }: { label: string; value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  return (
    <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">{label}</span>
      <input className={hrInput} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" {...rest} />
    </label>
  );
}
