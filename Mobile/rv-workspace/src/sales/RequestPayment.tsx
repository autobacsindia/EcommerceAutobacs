/**
 * "Request payment" — one Razorpay link for the whole amount, or split into
 * parts (RV web SalesOrderPayment → RequestPayment).
 *
 * MONEY PATH: the amount to request is the server's (`payment.amountToRequest`).
 * The boxes hold what the seller types; "Split evenly" only fills them in. The
 * line under the boxes is a check on this phone so a typing slip shows before
 * sending — it is not a result. The server adds the parts up itself and creates
 * nothing unless they match; afterwards the screen shows the links it made.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation } from '@tanstack/react-query';
import { dealApi, errorMessage, type SalesOrder } from '../api';
import { MAX_PARTS, cleanAmount, evenSplit, splitCheck } from '../lib/deal';
import { rupees } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';

export function RequestPayment({ order: o, toRequest, onDone, onRefused }: {
  order: SalesOrder; toRequest: number;
  /** The links were made: close the form and read the order again. */
  onDone: () => void;
  /** The server refused: read the order again, keep the form and its message. */
  onRefused: () => void;
}) {
  const [amounts, setAmounts] = useState<string[]>([String(toRequest)]);
  const c = splitCheck(toRequest, amounts);
  // Success or refusal, the order is read again: the server's links are what is shown.
  const request = useMutation({ meta: { haptic: true }, mutationFn: () => dealApi.requestPayment(o.id, c.values), onSuccess: onDone, onError: onRefused });
  const busy = request.isPending;
  const many = amounts.length > 1;

  return (
    <Section title={`Request payment — ${rupees(toRequest)}`}>
      <T kind="small">
        One link for the whole amount, or split it into parts (for example to stay under Razorpay&apos;s per-payment limit). Each part is its own secure link; the order goes to Procurement when every part is paid.
      </T>
      <T kind="label">Split evenly</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {[1, 2, 3, 4].map((n) => (
          <Button key={n} label={n === 1 ? 'One payment' : `${n} parts`} disabled={busy}
            onPress={() => setAmounts(evenSplit(toRequest, n).map(String))} />
        ))}
      </View>
      {amounts.map((a, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Field label={`Part ${i + 1} (₹)`} value={a} keyboardType="decimal-pad" editable={!busy}
              accessibilityLabel={`Amount for part ${i + 1}`}
              onChangeText={(t) => setAmounts(amounts.map((x, j) => (j === i ? cleanAmount(t) : x)))} />
          </View>
          {many ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove part ${i + 1}`} hitSlop={8} disabled={busy}
              onPress={() => setAmounts(amounts.filter((_, j) => j !== i))} style={{ padding: spacing.sm }}>
              <Ionicons name="trash-outline" size={22} color={colors.bad} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {amounts.length < MAX_PARTS ? (
        <Button label="Add a part" icon="add" variant="ghost" disabled={busy}
          onPress={() => setAmounts([...amounts, c.left > 0 ? String(c.left) : ''])} />
      ) : null}
      <T kind="small" style={{ color: c.left === 0 ? colors.green : colors.bad }}>
        Check on this phone: {c.left === 0 ? `the parts add up to ${rupees(toRequest)}` : c.left > 0 ? `${rupees(c.left)} still to assign` : `${rupees(-c.left)} too much`}. The server checks again before it makes any link.
      </T>
      <ConfirmButton
        label={many ? `Create ${amounts.length} payment links` : 'Create payment link'} icon="link-outline"
        confirmLabel={many ? 'Yes, create the links' : 'Yes, create the link'}
        question={`Create ${many ? `${amounts.length} Razorpay payment links (${c.values.map((v) => rupees(v)).join(' + ')})` : `a Razorpay payment link for ${rupees(c.values[0] ?? 0)}`} on order ${o.orderNumber}? ${many ? 'Each is' : 'It is'} valid for 48 hours. Nothing is sent to the customer yet.`}
        loading={busy} disabled={!c.ok} onConfirm={() => request.mutate()}
      />
      {request.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(request.error)}</T> : null}
    </Section>
  );
}
