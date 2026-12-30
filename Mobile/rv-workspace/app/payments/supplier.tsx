/**
 * Ask accounts to pay a supplier (POST /payment-requests/supplier, multipart) —
 * RV web's PaymentRequestForm for a supplier:
 *   for an order's item (or one supplier part of it)   procurement; opened from the order
 *   goods bought from a supplier, not for one order    every team ("Pay a supplier")
 * A saved supplier is sent by id: the server copies its bank / UPI details itself.
 * A new one is typed here with its pay details (never logged or stored on the phone)
 * and may be saved for next time; one not for an order must be saved.
 * A foreign-currency bill sends what was billed; the rupees are recorded when paid.
 *
 * Money: the bill amount is what the person typed — the server validates it,
 * takes supplier credit off it when ticked (its own figure, under a lock) and
 * checks the margin. Below the minimum margin it answers MARGIN_BELOW with the
 * numbers; the form then asks for the reason accounts will see, as RV web does.
 * A double tap or a retry cannot raise two: the button is off while sending, and
 * the server refuses a second open payment for the same item / part (409); a
 * payment not for an order carries one clientId per form, stored once.
 * Made-to-order deals paid in parts are on the order itself (src/orders/SupplierDeal).
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, clientId, errorMessage, moneyApi, teamsApi, type Frame, type PickedSupplier } from '../../src/api';
import { raisedNotice } from '../../src/api/money';
import { moneyIn } from '../../src/api/dues';
import { cleanMoneyText, isMoney } from '../../src/lib/payEdit';
import { payeeDraft, payeeProblem } from '../../src/lib/payee';
import { PayeeFields } from '../../src/payments/PayeeFields';
import { Tick } from '../../src/payments/parts';
import { PickedSupplierRow, SupplierPick } from '../../src/payments/SupplierPick';
import { Choice } from '../../src/returns/ReturnForms';
import { PhotoStrip } from '../../src/orders/dispatchParts';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY, orderPaymentsKey, SUPPLIERS_KEY, WORK_QUEUE_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';
import { showToast } from '../../src/ui/toast';
import { Pressable } from '../../src/ui/selectable';

const MAX_BILLS = 5;

export default function SupplierPayment() {
  const params = useLocalSearchParams<{ orderId?: string; orderNumber?: string; itemId?: string; item?: string; partId?: string; supplier?: string; amount?: string; description?: string; reference?: string }>();
  const orderId = params.orderId ? String(params.orderId) : '';
  const itemId = params.itemId ? String(params.itemId) : '';
  const forOrder = !!orderId && !!itemId;
  const qc = useQueryClient();

  const [search, setSearch] = useState(params.supplier ? String(params.supplier) : '');
  const [picked, setPicked] = useState<PickedSupplier | null>(null);
  const [useCredit, setUseCredit] = useState(false);
  const [amount, setAmount] = useState(params.amount ? String(params.amount) : '');
  const [description, setDescription] = useState(params.description ? String(params.description) : '');
  const [reference, setReference] = useState(params.reference ? String(params.reference) : '');
  const [payee, setPayee] = useState(() => payeeDraft(null, 'upi'));
  const [saveSupplier, setSaveSupplier] = useState(false);
  const [currency, setCurrency] = useState('INR');
  const [qr, setQr] = useState<Frame[]>([]);
  const [bills, setBills] = useState<Frame[]>([]);
  const [confirming, setConfirming] = useState(false);
  // Set by the server's MARGIN_BELOW answer: its words, then the reason typed here.
  const [marginBlock, setMarginBlock] = useState('');
  const [marginReason, setMarginReason] = useState('');
  const cid = useRef(clientId());

  const options = useQuery({ queryKey: [...EXPENSE_OPTIONS_KEY, 'procurement'], queryFn: () => teamsApi.expenseOptions('procurement'), staleTime: 10 * 60_000 });
  const currencies = options.data?.currencies ?? [];
  const typedPayee = { ...payee, name: search };
  // What the picked supplier owes us in this currency: the server's figure, and only for the teams it shows it to.
  const credit = picked?.credit?.find((b) => b.currency === currency && b.owed > 0);

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => moneyApi.raiseSupplierPayment({
      amount: cleanMoneyText(amount), description, reference, currency, supplierId: picked?.id, payee: picked ? undefined : typedPayee, saveSupplier, qr, useCredit: !!credit && useCredit,
      order: forOrder ? { orderId, itemIds: [itemId], partId: params.partId ? String(params.partId) : undefined } : undefined,
      clientId: cid.current, marginReason: marginBlock ? marginReason : '', bills,
    }),
    onSuccess: (r) => {
      showToast({ text: raisedNotice(r), icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
    onError: (e) => {
      setConfirming(false);
      // Below the minimum margin: show the server's numbers and ask why, instead of a plain error.
      if (e instanceof ApiError && e.code === 'MARGIN_BELOW') setMarginBlock(errorMessage(e));
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }),
      qc.invalidateQueries({ queryKey: HOME_KEY }),
      qc.invalidateQueries({ queryKey: SUPPLIERS_KEY }),
      ...(forOrder ? [
        qc.invalidateQueries({ queryKey: ['order', orderId] }),
        qc.invalidateQueries({ queryKey: orderPaymentsKey(orderId) }),
        qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }),
      ] : []),
    ]),
  });

  const typed = isMoney(amount) ? Number(cleanMoneyText(amount)) : 0;
  const who = picked?.name ?? search.trim();
  const problem = picked?.payment?.method === 'none' ? `Add how we pay ${picked.name} (bank or UPI) in Suppliers first.`
    : !picked && payeeProblem(typedPayee, { optional: false, hasQr: qr.length > 0 }) ? payeeProblem(typedPayee, { optional: false, hasQr: qr.length > 0 })
    : !picked && !forOrder && !saveSupplier ? 'Pick the supplier from the list, or tick “Save as a new supplier”.'
    : !(typed > 0) ? 'Enter the bill amount.'
    : !forOrder && description.trim().length < 3 ? 'Say what was bought (for example “20 floor mats, bill 4471”).'
    : marginBlock && marginReason.trim().length < 3 ? 'Say why the margin is lower — accounts will see it.'
    : '';
  const plainError = send.error && !(send.error instanceof ApiError && send.error.code === 'MARGIN_BELOW') ? errorMessage(send.error) : '';
  const edit = <V,>(set: (v: V) => void) => (v: V) => { setConfirming(false); set(v); };

  return (
    <Screen>
      <Stack.Screen options={{ title: forOrder ? 'Request supplier payment' : 'Pay a supplier' }} />
      <Card style={{ gap: 4 }}>
        {forOrder ? (
          <>
            <T kind="bodyBold">Order {params.orderNumber}</T>
            <T kind="small">{params.item}</T>
            <T kind="caption">Accounts approves it, then the admin pays. The item cannot ship until it is paid.</T>
          </>
        ) : (
          <>
            <T kind="bodyBold">Goods bought from a supplier</T>
            <T kind="caption">Not for one order — it goes under that supplier. Accounts approves it, then the admin pays.</T>
          </>
        )}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Supplier</T>
        {picked ? (
          <PickedSupplierRow s={picked} disabled={send.isPending} onChange={() => { setPicked(null); setUseCredit(false); setConfirming(false); }} />
        ) : (
          <>
            <SupplierPick label="Pick a saved supplier, or type a new name" name={search} onName={edit(setSearch)} onPick={edit(setPicked)} />
            {search.trim().length >= 2 ? (
              <>
                <PayeeFields value={payee} onChange={edit(setPayee)} optional={false} />
                <PhotoStrip photos={qr} onChange={edit(setQr)} max={1} label="Their payment QR" />
                <Tick on={saveSupplier} onChange={edit(setSaveSupplier)} label={forOrder ? 'Save as a new supplier for next time' : 'Save as a new supplier (needed: it is not for an order)'} />
              </>
            ) : null}
          </>
        )}
        {picked && credit ? (
          <Pressable
            onPress={() => { setConfirming(false); setUseCredit((x) => !x); }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: useCredit }}
            style={{ flexDirection: 'row', gap: spacing.sm, backgroundColor: colors.greenSoft, borderRadius: radius.md, padding: 10 }}
          >
            <Ionicons name={useCredit ? 'checkbox' : 'square-outline'} size={22} color={colors.green} />
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">Use supplier credit on this payment</T>
              <T kind="small">{picked.name} owes us {credit.owedText}. The server takes as much of it as it can off this bill and shows what is left to pay.</T>
            </View>
          </Pressable>
        ) : null}
      </Card>

      <Card style={{ gap: spacing.sm }}>
        {currencies.length > 1 ? <Choice value={currency} onChange={edit((c: string) => { setCurrency(c); setUseCredit(false); })} options={currencies.map((c) => ({ value: c.code, label: c.code }))} /> : null}
        {currency !== 'INR' ? <T kind="caption">Accounts approves it in {currency}. The rupee amount is what the bank takes; the admin records it when paying.</T> : null}
        <Field label={`Bill amount (${currency === 'INR' ? '₹' : currency})`} keyboardType="decimal-pad" placeholder="0" value={amount} onChangeText={edit(setAmount)} maxLength={12} />
        <Field label={forOrder ? 'Details (optional)' : 'What was bought'} placeholder={forOrder ? 'e.g. bill 4471' : 'e.g. 20 floor mats, bill 4471'} multiline maxLength={1000} value={description} onChangeText={setDescription} />
        <Field label="Supplier invoice number / other ID (optional)" maxLength={80} value={reference} onChangeText={setReference} />
        <PhotoStrip photos={bills} onChange={setBills} max={MAX_BILLS} label="The bill (photo or PDF)" />
      </Card>

      {marginBlock ? (
        <Card style={{ gap: spacing.sm, borderColor: colors.warn }}>
          <T kind="bodyBold" style={{ color: colors.warn }}>{marginBlock}</T>
          <Field label="Why is the margin lower? (accounts sees this)" multiline maxLength={500} value={marginReason} onChangeText={edit(setMarginReason)} />
        </Card>
      ) : null}

      {plainError ? <T kind="small" style={{ color: colors.bad }}>{plainError}</T> : null}
      {confirming ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Ask accounts to approve a {moneyIn(currency, typed)} bill to {who}?</T>
          {credit && useCredit ? <T kind="small">Supplier credit comes off it — the server works out what is left to transfer.</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setConfirming(false)} style={{ flex: 1 }} disabled={send.isPending} />
            <Button label="Yes, send it" variant="primary" onPress={() => send.mutate()} loading={send.isPending} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <>
          {problem && (who || amount) ? <T kind="small" style={{ color: colors.warn }}>{problem}</T> : null}
          <Button
            label={marginBlock ? 'Send to accounts with reason' : 'Send for approval'}
            variant="primary"
            icon="send-outline"
            onPress={() => setConfirming(true)}
            disabled={!!problem}
          />
        </>
      )}
      <T kind="caption" style={{ textAlign: 'center' }}>
        Made-to-order deals paid in parts are set up on the order itself.
      </T>
    </Screen>
  );
}
