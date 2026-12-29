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
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useAccess, useMe } from '../../src/auth/session';
import { TeamPicker } from '../../src/ui/TeamPicker';
import { clientId as newClientId, errorMessage, teamsApi, type ExpenseCategory, type Frame } from '../../src/api';
import {
  autoRoundOff, CUSTOM, customPayload, customProblem, emptyCustom, emptyRow, figures, rupeesInWords, rupeesText,
  type CustomDraft, type CustomRowDraft,
} from '../../src/lib/customPayment';
import { DateField } from '../../src/ui/DateField';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';

const REIMBURSEMENT = 'reimbursement';
const MAX_BILLS = 5;

function ChipPick<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V | ''; onChange: (v: V) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
              borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
            }}
          >
            <T kind="small" style={{ color: on ? colors.green : colors.ink }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

function RowEditor({
  row, n, gstRates, onChange, onRemove, amount,
}: { row: CustomRowDraft; n: number; gstRates: number[]; onChange: (r: CustomRowDraft) => void; onRemove?: () => void; amount: string | null }) {
  const set = (k: keyof CustomRowDraft) => (v: string) => onChange({ ...row, [k]: v });
  return (
    <View style={{ gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: n > 1 ? 1 : 0, borderTopColor: colors.line }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">Item {n}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          {amount ? <T kind="bodyBold">{amount}</T> : null}
          {onRemove ? (
            <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove item ${n}`}>
              <Ionicons name="trash-outline" size={18} color={colors.bad} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <Field label="What it is for" value={row.description} onChangeText={set('description')} maxLength={200} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="Qty" value={row.qty} onChangeText={set('qty')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 2 }}><Field label="Rate ₹" value={row.rate} onChangeText={set('rate')} keyboardType="decimal-pad" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><Field label="Discount ₹" value={row.discount} onChangeText={set('discount')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="GST %" value={row.gstPct} onChangeText={set('gstPct')} keyboardType="decimal-pad" placeholder={gstRates.join(' / ')} /></View>
      </View>
    </View>
  );
}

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

  const setRow = (i: number) => (r: CustomRowDraft) => setDraft((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? r : x)) }));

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
        <Card style={{ gap: spacing.sm }}>
          <T kind="label">Custom payment</T>
          <DateField label="Date paid" value={draft.on} onChange={(on) => setDraft((d) => ({ ...d, on }))} />
          <T kind="small">Payment mode</T>
          <ChipPick options={custom.modes} value={draft.mode} onChange={(mode) => setDraft((d) => ({ ...d, mode }))} />
          {draft.mode === 'other' ? (
            <Field label="How was it paid?" value={draft.modeOther} onChangeText={(modeOther) => setDraft((d) => ({ ...d, modeOther }))} maxLength={60} />
          ) : null}
          <Field label="Category name (e.g. Office repair)" value={draft.label} onChangeText={(label) => setDraft((d) => ({ ...d, label }))} maxLength={60} />
          {custom.labels.length && !draft.label ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {custom.labels.slice(0, 6).map((l) => (
                <Pressable key={l} onPress={() => setDraft((d) => ({ ...d, label: l }))} accessibilityRole="button" accessibilityLabel={`Use ${l}`}>
                  <Chip label={l} tone="grey" />
                </Pressable>
              ))}
            </View>
          ) : null}
          {draft.rows.map((r, i) => (
            <RowEditor
              key={r.key}
              row={r}
              n={i + 1}
              gstRates={custom.gstRates}
              amount={figs.rows[i] ? rupeesText(figs.rows[i]!.totalPaise) : null}
              onChange={setRow(i)}
              onRemove={draft.rows.length > 1 ? () => setDraft((d) => ({ ...d, rows: d.rows.filter((_, j) => j !== i) })) : undefined}
            />
          ))}
          {draft.rows.length < custom.maxRows ? (
            <Button label="Add an item" icon="add-outline" onPress={() => setDraft((d) => ({ ...d, rows: [...d.rows, emptyRow()] }))} />
          ) : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Field label="Extra (+) / deduction (−) ₹" value={draft.extra} onChangeText={(extra) => setDraft((d) => ({ ...d, extra }))} keyboardType="numbers-and-punctuation" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Name it (Delivery, TDS)" value={draft.extraLabel} onChangeText={(extraLabel) => setDraft((d) => ({ ...d, extraLabel }))} maxLength={40} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Field label="Round-off ₹" value={draft.roundOff} onChangeText={(roundOff) => setDraft((d) => ({ ...d, roundOff }))} keyboardType="numbers-and-punctuation" />
            </View>
            <Button label="Round it" onPress={() => setDraft((d) => ({ ...d, roundOff: autoRoundOff(d) }))} style={{ flex: 1 }} />
          </View>
          <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: spacing.md, gap: 4 }}>
            <Line label="Subtotal" value={rupeesText(figs.subtotalPaise)} />
            {figs.discountPaise ? <Line label="Discount" value={`−${rupeesText(figs.discountPaise)}`} /> : null}
            {figs.gstPaise ? <Line label="GST" value={rupeesText(figs.gstPaise)} /> : null}
            {figs.extraPaise ? <Line label={draft.extraLabel || 'Extra'} value={rupeesText(figs.extraPaise)} /> : null}
            {figs.roundOffPaise ? <Line label="Round-off" value={rupeesText(figs.roundOffPaise)} /> : null}
            <Line label="Total" value={rupeesText(figs.totalPaise)} bold />
            {figs.totalPaise > 0 ? <T kind="caption">{rupeesInWords(figs.totalPaise)}</T> : null}
            <T kind="caption">Accounts’ system checks this total again before it is saved.</T>
          </View>
        </Card>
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

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
      <T kind={bold ? 'bodyBold' : 'small'}>{label}</T>
      <T kind={bold ? 'bodyBold' : 'small'}>{value}</T>
    </View>
  );
}
