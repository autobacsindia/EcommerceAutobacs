/**
 * Customers · B2B / B2C (RV web: /team/customers) — accounts and the admin.
 * Every website customer; search; switch an account between business and
 * personal and edit its company name / GSTIN, each change with a reason.
 *   GET /staff/customers?filter&q&cursor     keyset pages, server-side search
 *   GET /staff/customers/:id                 the account + its change history
 *   PUT /staff/customers/:id/account-type    { accountType, business?, reason, expectedType }
 * `expectedType` is the type this screen showed: if someone changed it
 * meanwhile the server answers 409, its message is shown and the account is
 * read again. Nothing changes on screen before the server answers. The screen
 * shows what RV web shows (name, email, phone, GST details) and logs nothing.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, salesApi, type AccountTypeBody, type Customer, type CustomerFilter } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { accountChangeProblems, accountTypeBody, accountTypeLabel, type AccountChoice, type BusinessForm } from '../src/lib/sales';
import { CUSTOMERS_KEY, customerKey } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { Pressable } from '../src/ui/selectable';

const FILTERS: { value: CustomerFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'business', label: 'B2B' },
  { value: 'personal', label: 'B2C' },
  { value: 'likely_business', label: 'Likely B2B' },
];
const SOURCE = { signup: 'Sign-up', customer: 'Customer', accounts: 'Accounts' } as const;

function Editor({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const one = useQuery({ queryKey: customerKey(id), queryFn: () => salesApi.customer(id) });
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: AccountTypeBody) => salesApi.setAccountType(id, body),
    onSuccess: (next) => {
      qc.setQueryData(customerKey(id), next);
      void qc.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      setSaved(true);
    },
    // 409 = someone changed it meanwhile: show the server's words and read it again.
    onError: () => void qc.invalidateQueries({ queryKey: customerKey(id) }),
  });
  if (one.isPending) return <T kind="small">Loading…</T>;
  if (one.error || !one.data) return <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} />;
  const c = one.data;
  return (
    // Keyed by the saved copy: the boxes always start from what the server holds now.
    <EditorForm
      key={`${c.accountType}:${c.business?.gstin ?? ''}:${c.business?.legalName ?? ''}:${c.changes?.length ?? 0}`}
      c={c}
      saving={save.isPending}
      error={save.error ? errorMessage(save.error) : ''}
      saved={saved}
      onTouch={() => { setSaved(false); save.reset(); }}
      onSave={(body) => save.mutate(body)}
      onClose={onClose}
    />
  );
}

function EditorForm({ c, saving, error, saved, onTouch, onSave, onClose }: {
  c: Customer; saving: boolean; error: string; saved: boolean; onTouch: () => void; onSave: (body: AccountTypeBody) => void; onClose: () => void;
}) {
  const [choice, setChoice] = useState<AccountChoice | null>(c.accountType === 'enterprise' ? 'business' : 'personal');
  const [form, setForm] = useState<BusinessForm>({ legalName: c.business?.legalName ?? '', tradeName: c.business?.tradeName ?? '', gstin: c.business?.gstin ?? '' });
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof accountChangeProblems>>({});
  const touch = () => { if (saved || error) onTouch(); };
  const submit = () => {
    const e = accountChangeProblems(choice, form, reason);
    setErrors(e);
    // expectedType = the type this screen is showing.
    if (Object.keys(e).length === 0 && choice) onSave(accountTypeBody(choice, form, reason, c.accountType));
  };

  return (
    <View style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
      <T kind="small">
        Now: {accountTypeLabel(c.accountType)}. Business accounts pay the regular website price — no coupons, festival offer, Roav
        points or ₹0-delivery offer. Orders already placed do not change.
      </T>
      <Segmented
        value={choice}
        onChange={(v) => { setChoice(v); touch(); }}
        options={[{ value: 'personal', label: 'Personal (B2C)' }, { value: 'business', label: 'Business (B2B)' }]}
      />
      {errors.choice ? <T kind="small" style={{ color: colors.bad }}>{errors.choice}</T> : null}
      {choice === 'business' ? (
        <>
          <Field label="Company name (as registered for GST)" value={form.legalName} maxLength={200} error={errors.legalName}
            onChangeText={(legalName) => { setForm({ ...form, legalName }); touch(); }} />
          <Field label="Trade name (optional)" value={form.tradeName} maxLength={200} onChangeText={(tradeName) => { setForm({ ...form, tradeName }); touch(); }} />
          <Field label="GSTIN" value={form.gstin} maxLength={15} autoCapitalize="characters" autoCorrect={false} error={errors.gstin}
            onChangeText={(v) => { setForm({ ...form, gstin: v.replace(/\s/g, '').toUpperCase() }); touch(); }} />
        </>
      ) : null}
      <Field label="Reason (kept in the history)" value={reason} maxLength={300} placeholder="e.g. Buys for his garage, sent GST certificate" error={errors.reason}
        onChangeText={(v) => { setReason(v); touch(); }} />
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
      {saved ? <T style={{ color: colors.green }}>Saved.</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Close" onPress={onClose} disabled={saving} style={{ flex: 1 }} />
        <Button label="Save change" variant="primary" onPress={submit} loading={saving} style={{ flex: 1 }} />
      </View>
      <T kind="bodyBold">History</T>
      {!c.changes?.length ? (
        <T kind="caption">No changes recorded (an account from before 30 Nov 2026 is personal until changed).</T>
      ) : c.changes.map((h, i) => (
        <T key={`${h.at}-${i}`} kind="caption">
          {formatWhen(h.at)} · {SOURCE[h.source] ?? h.source}{h.byName ? ` (${h.byName})` : ''}: {h.from ? `${accountTypeLabel(h.from)} → ` : ''}{accountTypeLabel(h.to)}
          {h.after?.gstin && h.before?.gstin !== h.after.gstin ? ` · GSTIN ${h.before?.gstin || 'none'} → ${h.after.gstin}` : ''}
          {h.after?.legalName && h.before?.legalName && h.before.legalName !== h.after.legalName ? ` · name “${h.before.legalName}” → “${h.after.legalName}”` : ''}
          {h.reason ? ` · “${h.reason}”` : ''}
        </T>
      ))}
    </View>
  );
}

function Row({ c, open, onToggle }: { c: Customer; open: boolean; onToggle: () => void }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${c.name || 'Customer'}, ${accountTypeLabel(c.accountType)}`}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{c.name || 'No name'}{c.isGuest ? ' (guest)' : ''}</T>
            <T kind="small">{[c.email, c.phone].filter(Boolean).join(' · ') || 'No contact details'}</T>
            {c.business ? <T kind="caption">{[c.business.legalName, c.business.gstin].filter(Boolean).join(' · ')}</T> : null}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <Chip label={c.accountType === 'enterprise' ? 'B2B' : 'B2C'} tone={c.accountType === 'enterprise' ? 'info' : 'grey'} />
            {c.accountTypePending ? <Chip label="Not chosen yet" tone="warn" /> : null}
            {c.likelyBusiness && c.accountType !== 'enterprise' ? <Chip label="Likely business" tone="warn" /> : null}
          </View>
        </View>
      </Pressable>
      {open ? <Editor id={c.id} onClose={onToggle} /> : null}
    </Card>
  );
}

export default function Customers() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<CustomerFilter>('all');
  // `q`: opened from the app-wide search with that customer filled in.
  const asked = String(useLocalSearchParams<{ q?: string }>().q ?? '');
  const [typed, setTyped] = useState(asked);
  const [q, setQ] = useState(asked);
  const [openId, setOpenId] = useState<string | null>(null);
  // Search as you type, but not one request per key.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);
  const query = useInfiniteQuery({
    queryKey: [...CUSTOMERS_KEY, 'list', filter, q],
    queryFn: ({ pageParam }) => salesApi.customers({ filter, q, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CUSTOMERS_KEY }));

  return (
    <Screen {...pull}>
      <T kind="small">Switch an account between business (B2B) and personal (B2C), and edit the company name and GSTIN. Every change needs a reason and is kept.</T>
      <Segmented value={filter} onChange={(v) => { setFilter(v); setOpenId(null); }} options={FILTERS} />
      <Field label="Search" placeholder="Name, email, phone or GSTIN" value={typed} onChangeText={setTyped} autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      <PagedList
        query={query}
        what="Customers"
        rowsOf={(p) => p.customers}
        empty={<Empty icon="people-outline" title="No customers match" />}
        render={(rows) => rows.map((c) => <Row key={c.id} c={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} />)}
      />
    </Screen>
  );
}
