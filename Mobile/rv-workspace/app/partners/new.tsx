/**
 * Make an RV Partner login for a supplier (RV web Accounts → Add supplier login);
 * procurement and the admin.
 *   GET  /suppliers?q=                       choose a supplier we already buy from
 *   POST /procurement/partners/accounts      the login; its temporary password comes back this once
 * A second press cannot make a second login: the server refuses an email or a
 * supplier that already has one. The password stays in this screen's state only.
 */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, partnersApi, queuesApi, type CreateLoginInput, type LoginCredentials } from '../../src/api';
import { fillLogin, loginBody, loginProblem, type LoginDraft } from '../../src/lib/partners';
import { CredentialsCard } from '../../src/partners/CredentialsCard';
import { colors } from '../../src/theme';
import { Button, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { useDebounced } from '../../src/ui/useDebounced';
import { PARTNERS_KEY, SUPPLIERS_KEY } from '../../src/work/keys';

const EMPTY: LoginDraft = { companyName: '', contactName: '', email: '', phone: '', city: '' };

export default function NewPartnerLogin() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<CreateLoginInput['mode']>('link');
  const [f, setF] = useState<LoginDraft>(EMPTY);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const [made, setMade] = useState<LoginCredentials | null>(null);
  const q = useDebounced(search.trim());
  const looking = mode === 'link' && q.length >= 2;
  const found = useQuery({ queryKey: [...SUPPLIERS_KEY, 'login-pick', q], queryFn: () => queuesApi.suppliers({ q }), enabled: looking });
  const create = useMutation({
    meta: { haptic: true },
    // Into screen state, not the mutation's result: no cache ever holds the password.
    mutationFn: async () => { setMade(await partnersApi.createLogin(loginBody(mode, picked?.id ?? null, f))); },
    onSettled: () => Promise.all([PARTNERS_KEY, SUPPLIERS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  const set = (k: keyof LoginDraft) => (v: string) => { create.reset(); setF((old) => ({ ...old, [k]: v })); };
  const change = (m: CreateLoginInput['mode']) => { create.reset(); setMode(m); if (m === 'new') setPicked(null); };
  const problem = loginProblem(mode, picked?.id ?? null, f);

  if (made) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Add supplier login' }} />
        <CredentialsCard result={made} heading="Login made" onClose={() => router.replace({ pathname: '/partners/account/[id]', params: { id: made.account.id } })} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Add supplier login' }} />
      <T kind="small">The supplier signs in to the RV Partner app with this email. You will see a temporary password once: send it to them yourself. They must choose their own password the first time they sign in.</T>
      <Segmented value={mode} onChange={change} options={[{ value: 'link', label: 'We already buy from them' }, { value: 'new', label: 'A new supplier' }]} />
      {mode === 'link' ? (
        <>
          <Field label="Search our suppliers by name" value={search} onChangeText={setSearch} autoCorrect={false} />
          {picked ? <T kind="bodyBold">Linking to {picked.name}</T> : null}
          {looking && found.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(found.error)}</T> : null}
          {looking && found.data && !found.data.suppliers.length ? <T kind="caption">No supplier with that name. Choose “A new supplier” instead.</T> : null}
          {looking ? (found.data?.suppliers ?? []).map((s) => (
            <Button key={s.id} label={[s.name, s.phone].filter(Boolean).join(' · ')} variant={picked?.id === s.id ? 'primary' : 'outline'} disabled={create.isPending}
              onPress={() => { create.reset(); setPicked({ id: s.id, name: s.name }); setF((old) => fillLogin(old, s)); }} />
          )) : null}
        </>
      ) : null}
      <Field label="Company name" value={f.companyName} onChangeText={set('companyName')} maxLength={120} />
      <Field label="Contact person" value={f.contactName} onChangeText={set('contactName')} maxLength={120} />
      <Field label="Email (they sign in with it)" value={f.email} onChangeText={set('email')} maxLength={160} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
      <Field label="Mobile" value={f.phone} onChangeText={set('phone')} maxLength={16} keyboardType="phone-pad" />
      <Field label="City (optional)" value={f.city} onChangeText={set('city')} maxLength={80} />
      {create.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(create.error)}</T> : problem ? <T kind="caption">{problem}</T> : null}
      <ConfirmButton label="Make login" confirmLabel="Yes, make it" disabled={!!problem || create.isPending} loading={create.isPending}
        question={`Make a Partner app login for ${f.companyName.trim()} (${f.email.trim()})${picked ? `, linked to ${picked.name}` : ', and add them to our Suppliers list'}?`}
        onConfirm={() => create.mutate()} />
    </Screen>
  );
}
