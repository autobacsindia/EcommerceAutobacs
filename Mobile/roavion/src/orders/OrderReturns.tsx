/**
 * Every return on one order, each with its own progress, like the website's
 * order page (components/orders/OrderReturns.tsx). The status, the amount and
 * the courier are the server's; nothing is worked out here.
 */
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { CustomerReturn } from '../api/returns';
import { rupeesExact } from '../checkout/summary';
import { RETURN_STEPS, returnHeading, returnReasonLabel, returnRefundNote, returnStepsDone } from '../returns/rules';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { parcelDate } from './parcels';
import { Text } from '../ui/selectable';

export function OrderReturns({ returns, itemName }: {
  returns: CustomerReturn[];
  itemName: (orderItemId: string | null, productId: string | null) => string;
}) {
  if (!returns.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>Your return{returns.length > 1 ? `s (${returns.length})` : ''}</Text>
      {returns.map((r, i) => {
        const closed = r.status === 'rejected' || r.status === 'cancelled';
        const done = returnStepsDone(r);
        const raised = parcelDate(r.createdAt);
        const note = returnRefundNote(r.refund);
        return (
          <View key={r.id} style={[s.one, i > 0 && s.divider]}>
            <Text style={[s.heading, closed && { color: colors.red }]}>{returnHeading(r)}</Text>
            <Text style={s.muted}>Return #{r.id.slice(-8).toUpperCase()}{raised ? ` · raised ${raised}` : ''}</Text>
            {r.items.map((it, k) => (
              <Text key={k} style={s.text}>
                {it.name || itemName(it.orderItemId, it.productId)} × {it.quantity}
                {it.reason ? `, ${returnReasonLabel(it.reason)}` : ''}
              </Text>
            ))}
            {!closed ? (
              <View style={s.steps} accessible accessibilityLabel={`Return progress: ${RETURN_STEPS[done - 1]}`}>
                {RETURN_STEPS.map((label, n) => (
                  <View key={label} style={s.step}>
                    <Ionicons name={n < done ? 'checkmark-circle' : 'ellipse-outline'} size={14} color={n < done ? colors.green : colors.chrome} />
                    <Text style={[s.stepText, n < done && s.stepOn]}>{label}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {r.status === 'rejected' && r.rejectionReason ? <Text style={s.text}>Why: {r.rejectionReason}</Text> : null}
            {r.inspectionPassed === false ? (
              <Text style={s.text}>The item did not pass our check. We have emailed you the details.</Text>
            ) : null}
            {r.courier && r.status === 'courier_booked' ? (
              <Text style={s.text} selectable>
                Pickup: {r.courier.provider ? `${r.courier.provider} · ` : ''}AWB {r.courier.trackingNumber}
              </Text>
            ) : null}
            {r.refund.finalAmount !== null ? (
              <Text style={s.text}>
                Refund: <Text style={s.amount}>{rupeesExact(r.refund.finalAmount)}</Text>{note ? `. ${note}` : ''}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    padding: spacing.lg, gap: spacing.md,
  },
  title: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  one: { gap: spacing.xs },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.md },
  heading: { fontFamily: font.semibold, fontSize: fs(14), color: colors.green },
  muted: { ...type.caption, color: colors.muted },
  text: { ...type.small, color: colors.ink2 },
  amount: { fontFamily: font.semibold, color: colors.ink },
  steps: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xs, marginVertical: spacing.xs },
  step: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepText: { ...type.caption, color: colors.muted },
  stepOn: { fontFamily: font.semibold, color: colors.ink },
});
