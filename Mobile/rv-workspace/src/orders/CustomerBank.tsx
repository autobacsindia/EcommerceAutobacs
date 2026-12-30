/**
 * The customer's saved bank account, for refunds and NEFT only (RV web's
 * CustomerBankCard, same routes). Shown when the server sends canSeeCustomerBank.
 *
 * The cache holds the masked number only. The full number is fetched on "Show full
 * number" (the server writes down who looked), lives in this card's state and is
 * gone when the card closes. Nothing here is logged or written to the phone.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { orderMoneyApi, type BankForm, type CustomerBank } from '../api';
import { bankFormProblem, EMPTY_BANK } from '../api/orderMoney';
import { errorMessage } from '../api/http';
import { formatWhen } from '../lib/dates';
import { customerBankKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { Section } from '../ui/kit';
import { Actions, ActionText, ConfirmMoney, useMoneyAction } from './moneyParts';

export function CustomerBankCard({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const key = customerBankKey(orderId);
  const q = useQuery({ queryKey: key, queryFn: () => orderMoneyApi.customerBank(orderId), retry: 0 });
  const [mode, setMode] = useState<null | 'edit' | 'remove'>(null);
  const [form, setForm] = useState<BankForm>(EMPTY_BANK);
  const [full, setFull] = useState('');
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState('');

  const close = () => { setMode(null); setForm(EMPTY_BANK); setFull(''); };
  const onDone = (r: CustomerBank) => { qc.setQueryData(key, r); close(); };
  const save = useMoneyAction({ send: (f: BankForm) => orderMoneyApi.saveCustomerBank(orderId, f), records: [key], done: 'Bank details saved', onDone });
  const remove = useMoneyAction<void, CustomerBank>({ send: () => orderMoneyApi.removeCustomerBank(orderId), records: [key], done: 'Bank details removed', onDone });

  const show = async () => {
    setLooking(true);
    setLookError('');
    try { setFull(await orderMoneyApi.customerBankNumber(orderId)); } catch (err) { setLookError(errorMessage(err)); }
    setLooking(false);
  };

  // Not this person's to see, or an older server: show nothing, as on RV web.
  if (!q.data) return null;
  const { account, canReveal, canSave, hasMobile } = q.data;
  const problem = bankFormProblem(form);
  const set = (k: keyof BankForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Section title="Customer bank details">
      <T kind="caption">For refunds and NEFT. Stored encrypted.</T>
      {!hasMobile ? <T kind="small">This customer has no mobile number, so bank details cannot be saved for them.</T> : null}
      {hasMobile && account && mode !== 'edit' ? (
        <View style={{ gap: 4 }}>
          <T kind="bodyBold">{account.accountName}</T>
          <T>{full || account.accountNumber}</T>
          <T kind="small">{[account.ifsc, account.bankName].filter(Boolean).join(' · ')}</T>
          <T kind="caption">Saved{account.savedBy ? ` by ${account.savedBy}` : ''} · {formatWhen(account.updatedAt)}</T>
          {lookError ? <T kind="small" style={{ color: colors.bad }}>{lookError}</T> : null}
          {canReveal && !mode ? (
            <Button label={full ? 'Hide full number' : 'Show full number'} icon={full ? 'eye-off-outline' : 'eye-outline'} loading={looking} onPress={() => (full ? setFull('') : void show())} />
          ) : null}
        </View>
      ) : null}
      {hasMobile && !account && !mode ? <T kind="small">No bank details saved for this customer.</T> : null}
      {hasMobile && canSave && !mode ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label={account ? 'Change' : 'Add bank details'} icon="create-outline" onPress={() => { setFull(''); save.clear(); setMode('edit'); }} style={{ flex: 1 }} />
          {account ? <Button label="Remove" variant="danger" onPress={() => { setFull(''); remove.clear(); setMode('remove'); }} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
      {mode === 'edit' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small">Bank account only. Never enter card numbers, CVV or UPI PINs.</T>
          <Field label="Account holder’s name" value={form.accountName} onChangeText={set('accountName')} maxLength={120} autoComplete="off" />
          <Field label="Account number" value={form.accountNumber} onChangeText={set('accountNumber')} keyboardType="number-pad" maxLength={24} autoComplete="off" />
          <Field label="Account number again" value={form.confirmAccountNumber} onChangeText={set('confirmAccountNumber')} keyboardType="number-pad" maxLength={24} autoComplete="off" />
          <Field label="IFSC" value={form.ifsc} onChangeText={set('ifsc')} autoCapitalize="characters" autoCorrect={false} maxLength={11} />
          <Field label="Bank name (optional)" value={form.bankName} onChangeText={set('bankName')} maxLength={120} />
          {account ? <T kind="caption">Saving replaces the account ending {account.last4}.</T> : null}
          {problem && form.accountName ? <T kind="caption">{problem}</T> : null}
          <ActionText act={save} />
          <Actions act={save} label="Save" onPress={() => void save.run(form)} onBack={close} disabled={!!problem} backLabel="Cancel" />
        </View>
      ) : null}
      {mode === 'remove' && account ? (
        <ConfirmMoney
          title="Remove the saved bank details for this customer?"
          rows={[['Name', account.accountName], ['Account', account.accountNumber]]}
          act={remove}
          label="Yes, remove"
          onConfirm={() => void remove.run()}
          onBack={close}
          danger
        />
      ) : null}
    </Section>
  );
}
