/**
 * Ask accounts to pay a supplier (POST /payment-requests/supplier, multipart) —
 * RV web's PaymentRequestForm for a saved supplier:
 *   for an order's item (or one supplier part of it)   procurement; opened from the order
 *   goods bought from a supplier, not for one order    every team ("Pay a supplier")
 * The supplier is picked from the saved list (GET /suppliers?prefix=): the server
 * copies its bank / UPI details itself, so no account number is typed on a phone.
 *
 * Money: the bill amount is what the person typed — the server validates it,
 * takes supplier credit off it when ticked (its own figure, under a lock) and
 * checks the margin. Below the minimum margin it answers MARGIN_BELOW with the
 * numbers; the form then asks for the reason accounts will see, as RV web does.
 * A double tap or a retry cannot raise two: the button is off while sending, and
 * the server refuses a second open payment for the same item / part (409); a
 * payment not for an order carries one clientId per form, stored once.
 * Kept on RV web: a supplier not saved yet (typing bank details), foreign
 * currency bills, and made-to-order deals paid in parts.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, clientId, errorMessage, moneyApi, type Frame, type PickedSupplier } from '../../src/api';
import { raisedNotice } from '../../src/api/money';
import { rupees } from '../../src/lib/format';
import { PhotoStrip } from '../../src/orders/dispatchParts';
import { HOME_KEY, MY_PAYMENTS_KEY, orderPaymentsKey, WORK_QUEUE_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, T } from '../../src/ui';
import { showToast } from '../../src/ui/toast';
import { Pressable } from '../../src/ui/selectable';

const MAX_BILLS = 5;

function payLine(s: PickedSupplier): string {
  const p = s.payment;
  if (!p?.method || p.method === 'none') return 'No bank or UPI saved yet — add it on RV web before paying them';
  if (p.method === 'upi') return `UPI ${p.upiId ?? ''}`.trim();
  return ['Bank', p.bankName, p.accountMasked].filter(Boolean).join(' · ');
}

export default function SupplierPayment() {
  const params = useLocalSearchParams<{ orderId?: string; orderNumber?: string; itemId?: string; item?: string; partId?: string; supplier?: string }>();
  const orderId = params.orderId ? String(params.orderId) : '';
  const itemId = params.itemId ? String(params.itemId) : '';
  const forOrder = !!orderId && !!itemId;
  const qc = useQueryClient();

  const [search, setSearch] = useState(params.supplier ? String(params.supplier) : '');
  const [picked, setPicked] = useState<PickedSupplier | null>(null);
  const [useCredit, setUseCredit] = useState(false);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [bills, setBills] = useState<Frame[]>([]);
  const [confirming, setConfirming] = useState(false);
  // Set by the server's MARGIN_BELOW answer: its words, then the reason typed here.
  const [marginBlock, setMarginBlock] = useState('');
  const [marginReason, setMarginReason] = useState('');
  const cid = useRef(clientId());

  const word = search.trim();
  const found = useQuery({
    queryKey: ['supplier-picker', word.toLowerCase()],
    queryFn: () => moneyApi.pickSuppliers(word),
    enabled: !picked && word.length >= 2,
    staleTime: 60_000,
  });
  // What the picked supplier owes us in rupees — the server's figure, and only for the teams it shows it to.
  const credit = picked?.credit?.find((b) => b.currency === 'INR' && b.owed > 0);

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => moneyApi.raiseSupplierPayment({
      amount, description, reference, supplierId: picked!.id, useCredit: !!credit && useCredit,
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
      ...(forOrder ? [
        qc.invalidateQueries({ queryKey: ['order', orderId] }),
        qc.invalidateQueries({ queryKey: orderPaymentsKey(orderId) }),
        qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }),
      ] : []),
    ]),
  });

  const typed = Number(amount);
  const problem = !picked ? 'Choose the supplier.'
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
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
              <T kind="bodyBold" style={{ flex: 1 }}>{picked.name}</T>
              <Button label="Change" variant="ghost" onPress={() => { setPicked(null); setUseCredit(false); setConfirming(false); }} disabled={send.isPending} />
            </View>
            <T kind="small">{payLine(picked)}</T>
          </View>
        ) : (
          <>
            <Field label="Search saved suppliers" placeholder="Name starts with…" value={search} onChangeText={setSearch} autoCapitalize="words" />
            {found.isFetching ? <T kind="small">Searching…</T> : null}
            {found.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(found.error)}</T> : null}
            {(found.data ?? []).slice(0, 8).map((s) => (
              <Pressable
                key={s.id}
                onPress={() => setPicked(s)}
                accessibilityRole="button"
                accessibilityLabel={`Choose ${s.name}`}
                style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10, gap: 2 }}
              >
                <T kind="bodyBold">{s.name}</T>
                <T kind="caption">{payLine(s)}</T>
              </Pressable>
            ))}
            {found.data && !found.data.length && word.length >= 2 ? (
              <T kind="small">No saved supplier starts with “{word}”. A new supplier is added (with its bank details) on RV web.</T>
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
        <Field label="Bill amount (₹)" keyboardType="decimal-pad" placeholder="0" value={amount} onChangeText={edit(setAmount)} maxLength={12} />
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
          <T kind="bodyBold">Ask accounts to approve a {rupees(typed)} bill to {picked?.name}?</T>
          {credit && useCredit ? <T kind="small">Supplier credit comes off it — the server works out what is left to transfer.</T> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setConfirming(false)} style={{ flex: 1 }} disabled={send.isPending} />
            <Button label="Yes, send it" variant="primary" onPress={() => send.mutate()} loading={send.isPending} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <>
          {problem && (picked || amount) ? <T kind="small" style={{ color: colors.warn }}>{problem}</T> : null}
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
        A supplier not saved yet, foreign-currency bills and made-to-order deals paid in parts are raised on RV web.
      </T>
    </Screen>
  );
}
