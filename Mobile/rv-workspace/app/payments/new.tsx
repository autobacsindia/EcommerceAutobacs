/**
 * Raise an expense (POST /payment-requests/expenses) — the same form and rules
 * as RV web. The categories come from the server (GET /payment-requests/
 * expense-options), so each team only sees what it may raise.
 *   Plain expense    category, amount, details, who was paid (+ UPI), bill photos
 *   Custom payment   (accounts, operations — only when the server offers it)
 *                    date, mode, a category name, item rows (qty × rate − discount
 *                    + GST %), round-off, extra/deduction. The figures shown are a
 *                    preview (lib/customPayment, identical to RV web's); the server
 *                    works the total out itself and refuses a different one.
 *   Courier partner  (operations, procurement) has its own form: app/couriers/expense.tsx.
 *   Fuel / travel claims (reimbursement) have their own form: app/payments/fuel.tsx.
 * One clientId per form: a retried send is stored once. The button is off while
 * sending, so a double tap cannot raise two.
 */
import { useMemo, useRef, useState } from 'react';
import { router, Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccess, useMe } from '../../src/auth/session';
import { TeamPicker } from '../../src/ui/TeamPicker';
import { clientId as newClientId, errorMessage, teamsApi, type ExpenseCategory, type Frame } from '../../src/api';
import { CUSTOM, customPayload, customProblem, emptyCustom, figures, rupeesText, type CustomDraft } from '../../src/lib/customPayment';
import { ChipPick, CustomFields } from '../../src/payments/CustomFields';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';

const REIMBURSEMENT = 'reimbursement';
const MAX_BILLS = 5;

export default function RaiseExpense() {
  const qc = useQueryClient();
  // The admin has no team of their own: they name the team the expense is for,
  // and the server will not answer (400) until they do.
  const admin = useMe().role === 'admin';
  const [team, setTeam] = useState('');
  const courierAdd = useAccess().courierAdd && (!admin || team === 'operations' || team === 'procurement');
  const options = useQuery({
    queryKey: [...EXPENSE_OPTIONS_KEY, admin ? team : 'own'],
    queryFn: () => teamsApi.expenseOptions(admin ? team : undefined),
    staleTime: 10 * 60_000,
    enabled: !admin || !!team,
  });
  const cid = useRef(newClientId());

  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [details, setDetails] = useState('');
  const [payTo, setPayTo] = useState('');
  const [method, setMethod] = useState<'' | 'upi'>('');
  const [upiId, setUpiId] = useState('');
  const [phone, setPhone] = useState('');
  const [bills, setBills] = useState<Frame[]>([]);
  const [draft, setDraft] = useState<CustomDraft>(() => emptyCustom());
  const [problem, setProblem] = useState<string | null>(null);

  const opts = options.data;
  const custom = opts?.custom ?? null;
  const categories: ExpenseCategory[] = (opts?.categories ?? []).filter((c) => c.value !== REIMBURSEMENT && (c.value !== CUSTOM || !!custom));
  const chosen = categories.find((c) => c.value === category) ?? null;
  const isCustom = category === CUSTOM;
  const maxRoundOffPaise = Math.round((custom?.maxRoundOff ?? 0.99) * 100);
  const figs = useMemo(() => figures(draft, { maxRoundOffPaise }), [draft, maxRoundOffPaise]);

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.raiseExpense({
      category,
      description: details,
      payee: { name: payTo, method, upiId, phone },
      amount: isCustom ? undefined : amount,
      custom: isCustom ? customPayload(draft, figs) : undefined,
      bills,
      clientId: cid.current,
      team: admin ? team : undefined,
    }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]);
      router.back();
    },
  });

  function check(): string | null {
    if (!chosen) return 'Choose what the expense is for.';
    if (isCustom) {
      const p = customProblem(draft, figs);
      if (p) return p;
      if (payTo.trim().length < 2) return 'Say who was paid — fill in “Pay to”.';
    } else {
      const n = Number(amount.replace(/,/g, ''));
      if (!/^\d+(\.\d{1,2})?$/.test(amount.replace(/,/g, '').trim()) || !(n >= 1)) return 'Enter the amount in ₹ (at least ₹1).';
    }
    if (chosen.noteRequired && details.trim().length < 3) return 'Add details — say what it was for.';
    if (method === 'upi' && !upiId.trim()) return 'Enter their UPI ID, or choose “No payee details”.';
    return null;
  }

  const teamCard = admin ? (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Which team is this expense for?</T>
      <TeamPicker value={team} onChange={(v) => { setTeam(v); setCategory(''); setProblem(null); send.reset(); }} />
      {team ? null : <T kind="small">Choose a team to see what it can raise.</T>}
    </Card>
  ) : null;
  if (admin && !team) return <Screen><Stack.Screen options={{ title: 'Raise an expense' }} />{teamCard}</Screen>;
  if (options.isPending) return <DetailSkeleton />;
  if (options.error && !options.data) return <ErrorState message={errorMessage(options.error)} onRetry={() => void options.refetch()} />;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Raise an expense' }} />
      {teamCard}
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">What is it for?</T>
        {categories.length ? (
          <ChipPick options={categories} value={category} onChange={(v) => { setCategory(v); setProblem(null); }} />
        ) : (
          <T kind="small">Your team has no expense types to raise here. Use RV web.</T>
        )}
        {courierAdd ? <Button label="Paid or owed to a courier partner" icon="bicycle-outline" onPress={() => router.replace('/couriers/expense')} /> : null}
        {opts?.reimbursement ? <Button label="Fuel or travel claim instead" icon="car-outline" onPress={() => router.replace(admin ? { pathname: '/payments/fuel', params: { team } } : '/payments/fuel')} /> : null}
      </Card>

      {isCustom && custom ? (
        <CustomFields draft={draft} onChange={setDraft} custom={custom} figs={figs} />
      ) : chosen ? (
        <Card style={{ gap: spacing.sm }}>
          <Field label="Amount ₹" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
        </Card>
      ) : null}

      {chosen ? (
        <>
          <Card style={{ gap: spacing.sm }}>
            <Field
              label={chosen.noteRequired ? 'Details (required)' : 'Details'}
              value={details}
              onChangeText={setDetails}
              multiline
              maxLength={1000}
              placeholder="What was it for? Bill number, order…"
            />
            <Field label="Pay to (person or shop)" value={payTo} onChangeText={setPayTo} maxLength={120} />
            <Segmented value={method} onChange={setMethod} options={[{ value: '', label: 'No payee details' }, { value: 'upi', label: 'UPI' }]} />
            {method === 'upi' ? (
              <>
                <Field label="UPI ID" value={upiId} onChangeText={setUpiId} autoCapitalize="none" autoCorrect={false} maxLength={80} />
                <Field label="Their phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={20} />
              </>
            ) : null}
          </Card>

          <Card style={{ gap: spacing.sm }}>
            <T kind="label">Bills ({bills.length}/{MAX_BILLS})</T>
            <AttachedFiles files={bills} onChange={setBills} />
            <AttachButtons files={bills} onChange={setBills} max={MAX_BILLS} />
          </Card>

          {problem || send.error ? (
            <T kind="small" style={{ color: colors.bad }}>{problem ?? errorMessage(send.error)}</T>
          ) : null}
          <Button
            label={isCustom && figs.totalPaise > 0 ? `Send ${rupeesText(figs.totalPaise)} to accounts` : 'Send to accounts'}
            variant="primary"
            icon="send-outline"
            loading={send.isPending}
            onPress={() => {
              const p = check();
              setProblem(p);
              if (!p) send.mutate();
            }}
          />
        </>
      ) : null}
    </Screen>
  );
}
