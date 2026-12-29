/**
 * Raise an expense (POST /payment-requests/expenses) — the same form and rules
 * as RV web. The categories come from the server (GET /payment-requests/
 * expense-options), so each team only sees what it may raise.
 *   Plain expense    category, amount (any currency offered), details, who was paid (a saved
 *                    supplier, or a name with UPI, bank or card), bills, their QR, and the
 *                    order, task, project or other number it belongs to
 *   Goods from a supplier are steered to "Pay a supplier", which carries over what was typed.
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
import { clientId as newClientId, errorMessage, teamsApi, type ExpenseCategory, type Frame, type PickedSupplier } from '../../src/api';
import { moneyIn } from '../../src/api/dues';
import { cleanMoneyText, isMoney } from '../../src/lib/payEdit';
import { payeeDraft, payeeProblem } from '../../src/lib/payee';
import { PhotoStrip } from '../../src/orders/dispatchParts';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { OrderPick } from '../../src/payments/CourierPick';
import { PayeeFields } from '../../src/payments/PayeeFields';
import { PickedSupplierRow, SupplierPick } from '../../src/payments/SupplierPick';
import { TaskPick, type PickedTask } from '../../src/payments/TaskPick';
import { Choice } from '../../src/returns/ReturnForms';
import { CUSTOM, customPayload, customProblem, emptyCustom, figures, rupeesText, type CustomDraft } from '../../src/lib/customPayment';
import { ChipPick, CustomFields } from '../../src/payments/CustomFields';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';

const REIMBURSEMENT = 'reimbursement';
/** RV web's SUPPLIER_GOODS. */
const SUPPLIER_GOODS = ['product_purchase', 'import_purchase'];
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
  const [payee, setPayee] = useState(() => payeeDraft(null));
  const [supplier, setSupplier] = useState<PickedSupplier | null>(null);
  const [currency, setCurrency] = useState('INR');
  const [order, setOrder] = useState<{ id: string; number: string } | null>(null);
  const [task, setTask] = useState<PickedTask | null>(null);
  const [project, setProject] = useState('');
  const [reference, setReference] = useState('');
  const [qr, setQr] = useState<Frame[]>([]);
  const [asking, setAsking] = useState(false);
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
      payee: { ...payee, name: payTo },
      supplierId: supplier?.id,
      currency: isCustom ? undefined : currency,
      orderId: order?.id, taskId: task?.id, project, reference, qr,
      amount: isCustom ? undefined : cleanMoneyText(amount),
      custom: isCustom ? customPayload(draft, figs) : undefined,
      bills,
      clientId: cid.current,
      team: admin ? team : undefined,
    }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]);
      router.back();
    },
    onError: () => setAsking(false),
  });

  function check(): string | null {
    if (!chosen) return 'Choose what the expense is for.';
    if (isCustom) {
      const p = customProblem(draft, figs);
      if (p) return p;
      if (!supplier && payTo.trim().length < 2) return 'Say who was paid — fill in “Pay to”.';
    } else {
      if (!isMoney(amount) || (currency === 'INR' && Number(cleanMoneyText(amount)) < 1)) return currency === 'INR' ? 'Enter the amount in ₹ (at least ₹1).' : `Enter the bill amount in ${currency}.`;
    }
    if (chosen.noteRequired && details.trim().length < 3) return 'Add details — say what it was for.';
    return supplier ? null : payeeProblem(payee, { optional: true }) || null;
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

      {SUPPLIER_GOODS.includes(category) ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Paying a supplier for these goods?</T>
          <T kind="small">Raise it as a supplier payment instead. It then shows under that supplier, and the admin can pay all their bills in one transfer.</T>
          <Button label="Switch to supplier payment" onPress={() => router.replace({ pathname: '/payments/supplier', params: { amount, description: details, reference } })} />
          <T kind="caption">Keep it as an expense only for a shop or cash buy with no supplier account.</T>
        </Card>
      ) : null}
      {isCustom && custom ? (
        <CustomFields draft={draft} onChange={setDraft} custom={custom} figs={figs} />
      ) : chosen ? (
        <Card style={{ gap: spacing.sm }}>
          {(opts?.currencies?.length ?? 0) > 1 ? <Choice value={currency} onChange={setCurrency} options={opts!.currencies!.map((c) => ({ value: c.code, label: c.code }))} /> : null}
          {currency !== 'INR' ? <T kind="caption">Accounts approves it in {currency}. The rupee amount is what the bank takes; the admin records it when paying.</T> : null}
          <Field label={currency === 'INR' ? 'Amount ₹' : `Bill amount (${currency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0" />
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
            {supplier ? <PickedSupplierRow s={supplier} onChange={() => setSupplier(null)} disabled={send.isPending} /> : (
              <>
                <SupplierPick label="Pay to (person or shop, or pick a saved supplier)" name={payTo} onName={setPayTo} onPick={setSupplier} />
                <PayeeFields value={payee} onChange={setPayee} optional payment="expense" />
              </>
            )}
          </Card>

          <Card style={{ gap: spacing.sm }}>
            <T kind="label">What it belongs to (optional)</T>
            <OrderPick picked={order} onPick={setOrder} />
            <TaskPick picked={task} onPick={setTask} />
            <Field label="Project ID, e.g. PRJ-0007" value={project} onChangeText={setProject} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
            <Field label="Other ID, e.g. invoice INV-2231" value={reference} onChangeText={setReference} autoCorrect={false} maxLength={60} />
          </Card>

          <Card style={{ gap: spacing.sm }}>
            <T kind="label">Bills ({bills.length}/{MAX_BILLS})</T>
            <AttachedFiles files={bills} onChange={setBills} />
            <AttachButtons files={bills} onChange={setBills} max={MAX_BILLS} />
            {supplier ? null : <PhotoStrip photos={qr} onChange={setQr} max={1} label="Their payment QR (optional)" />}
          </Card>

          {problem || send.error ? (
            <T kind="small" style={{ color: colors.bad }}>{problem ?? errorMessage(send.error)}</T>
          ) : null}
          {asking ? (
            <ConfirmMoney question={`Send ${isCustom ? rupeesText(figs.totalPaise) : moneyIn(currency, Number(cleanMoneyText(amount)))} for ${chosen.label}, paid to ${supplier?.name || payTo.trim() || 'nobody named yet'}, to accounts?`}
              yes="Yes, send it" busy={send.isPending} onBack={() => setAsking(false)} onYes={() => send.mutate()} />
          ) : <Button
            label={isCustom && figs.totalPaise > 0 ? `Send ${rupeesText(figs.totalPaise)} to accounts` : 'Send to accounts'}
            variant="primary"
            icon="send-outline"
            loading={send.isPending}
            onPress={() => {
              const p = check();
              setProblem(p);
              if (!p) setAsking(true);
            }}
          />}
        </>
      ) : null}
    </Screen>
  );
}
