/**
 * Add or change one expense. The amount is read as digits (never float maths);
 * a save carries a key, so a retry after a lost reply adds ONE line.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type Expense, type ExpenseCategory, type ExpenseInput, type ExpenseMethod } from '../../src/api';
import { CATEGORY_LABEL, EXPENSE_CATEGORIES, EXPENSE_METHODS, METHOD_LABEL, amountInput, dayLabel, parseAmount, parseDay, todayIst } from '../../src/lib/expenses';
import { confirm } from '../../src/lib/dialog';
import { spacing } from '../../src/theme';
import { Banner, Button, Chips, Field, T } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const toTyped = (day: string) => { const [y, m, d] = day.split('-'); return `${d}/${m}/${y}`; };

function readParam(raw: string | string[] | undefined): Expense | null {
  try {
    return typeof raw === 'string' && raw ? (JSON.parse(raw) as Expense) : null;
  } catch {
    return null;
  }
}

function EditExpenseContent() {
  const params = useLocalSearchParams<{ id?: string; e?: string }>();
  const editing = readParam(params.e);
  const qc = useQueryClient();
  const [day, setDay] = useState(toTyped(editing?.day ?? todayIst()));
  const [amount, setAmount] = useState(editing ? amountInput(editing.amountPaise) : '');
  const [category, setCategory] = useState<ExpenseCategory>(editing?.category ?? 'purchase');
  const [method, setMethod] = useState<ExpenseMethod>(editing?.method ?? 'cash');
  const [paidTo, setPaidTo] = useState(editing?.paidTo ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [key] = useState(newKey);
  const [tried, setTried] = useState(false);

  const parsedDay = parseDay(day);
  const parsedAmount = parseAmount(amount);
  const done = () => { void qc.invalidateQueries({ queryKey: ['expenses'] }); router.back(); };

  const save = useMutation({
    mutationFn: (input: ExpenseInput) => (editing ? api.updateExpense(editing.id, input) : api.createExpense(input, key)),
    meta: { haptic: true },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api.deleteExpense(editing!.id), meta: { haptic: true }, onSuccess: done });

  const submit = () => {
    setTried(true);
    if (!parsedDay || !parsedAmount.ok) return;
    save.mutate({ day: parsedDay, amountPaise: parsedAmount.paise, category, method, paidTo: paidTo.trim(), note: note.trim() });
  };
  const askDelete = async () => {
    if (await confirm({ title: 'Delete this expense?', message: 'It is removed from your records and reports.', ok: 'Delete', destructive: true })) remove.mutate();
  };
  const busy = save.isPending || remove.isPending;

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <T kind="small" style={{ marginBottom: spacing.lg }}>Only you see this. It is not a bill to Autobacs.</T>
      <Field label="Amount" prefix="₹" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="1500"
        error={tried && !parsedAmount.ok ? parsedAmount.error : undefined} />
      <Field label="Date" value={day} onChangeText={setDay} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation"
        error={tried && !parsedDay ? 'Enter a real date, today or earlier, like 03/11/2026' : undefined}
        hint={parsedDay ? dayLabel(parsedDay) : undefined} />
      <T kind="label" style={{ marginBottom: 6 }}>What for</T>
      <Chips value={category} onChange={setCategory} options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))} />
      <View style={{ height: spacing.lg }} />
      <T kind="label" style={{ marginBottom: 6 }}>Paid by</T>
      <Chips value={method} onChange={setMethod} options={EXPENSE_METHODS.map((m) => ({ value: m, label: METHOD_LABEL[m] }))} />
      <View style={{ height: spacing.lg }} />
      <Field label="Paid to (optional)" value={paidTo} onChangeText={setPaidTo} maxLength={80} placeholder="e.g. Landlord, VRL Logistics" />
      <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={200} multiline placeholder="e.g. November rent" />
      {save.isError ? <Banner tone="error" style={{ marginBottom: spacing.md }}>{errorMessage(save.error)}</Banner> : null}
      {remove.isError ? <Banner tone="error" style={{ marginBottom: spacing.md }}>{errorMessage(remove.error)}</Banner> : null}
      <Button label={editing ? 'Save changes' : 'Save expense'} onPress={submit} loading={save.isPending} disabled={busy} />
      {editing ? <Button label="Delete" variant="danger" onPress={() => void askDelete()} disabled={busy} style={{ marginTop: spacing.sm }} /> : null}
    </KeyboardAwareScrollView>
  );
}

/** Feature switch "Expenses" (Developer head, staff panel → Feature switches). */
export default function EditExpense() {
  return <FeatureScreen feature="expenses" name="Expenses"><EditExpenseContent /></FeatureScreen>;
}
