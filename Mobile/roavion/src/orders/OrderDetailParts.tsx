/**
 * Order screen cards that mirror the website's order page: the price breakdown
 * (OrderDeliveryFees + OrderNetSummary + Razorpay offer + EMI notice), extra
 * charges (Pay now + receipt), the delivery address, and "Rate our service".
 *
 * Every amount is the server's (src/orders/orderMoney.ts). Nothing here adds
 * prices up or shows money before the server has said it.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { File, Paths } from 'expo-file-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchExtraChargeReceipt, fetchServiceRating, submitServiceRating } from '../api/account';
import { rupeesExact } from '../checkout/summary';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton, haptic, useToast } from '../ui';
import { safePayUrl } from './orderActions';
import type { Buyer } from './buyer';
import type { HistoryRow } from './history';
import { refundMethodLabel, refundStatusLabel, type ExtraCharge, type OrderMoney, type RefundInfo, type ShippingAddress } from './orderMoney';
import { RATING_COMMENT_MAX, STAR_LABELS, ratingEditNote, ratingWanted } from './serviceRating';
import { Pressable, Text } from '../ui/selectable';

const money = (n: number) => rupeesExact(n);

function Row({ label, value, tone, strong, sub }: { label: string; value: string; tone?: 'green' | 'muted'; strong?: boolean; sub?: string }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1 }}>
        <Text style={[strong ? s.rowStrong : s.rowLabel, tone === 'green' && s.green]}>{label}</Text>
        {sub ? <Text style={s.muted}>{sub}</Text> : null}
      </View>
      <Text style={[strong ? s.rowStrong : s.rowValue, tone === 'green' && s.green, tone === 'muted' && s.struck]}>{value}</Text>
    </View>
  );
}

/** Subtotal, GST, delivery fees, discount, total, then offers, refunds and extras. */
export function PriceBreakdown({ orderId, m }: { orderId: string; m: OrderMoney }) {
  const fees = m.deliveryFees;
  const festival = !!fees?.offer.applied;
  const waived = !!fees && fees.charged < fees.total;
  return (
    <View style={s.card}>
      <Text style={s.title}>Price details</Text>
      <Row label="Subtotal (before GST)" value={m.subtotalBeforeTax != null ? money(m.subtotalBeforeTax) : '—'} />
      <Row label="GST" value={money(m.tax)} />
      {!fees ? (
        <Row label="Shipping" value={m.shippingCost > 0 ? money(m.shippingCost) : '₹0 (no delivery fee)'} />
      ) : (
        <>
          {fees.lines.map((l) => (
            <Row
              key={l.code || l.label}
              label={l.label}
              value={festival ? `${money(0)} (offer)` : money(l.amount)}
              tone={festival ? 'green' : waived ? 'muted' : undefined}
              sub={festival ? `Was ${money(l.amount)}` : undefined}
            />
          ))}
          {festival ? (
            <View style={s.savings}>
              {m.savings ? (
                <>
                  <Row label="Shipping & fees waived" value={money(m.savings.deliveryFees)} tone="green" />
                  {m.savings.discount > 0 ? <Row label="Discount" value={money(m.savings.discount)} tone="green" /> : null}
                  <Row label="Total savings" value={money(m.savings.total)} tone="green" strong />
                </>
              ) : (
                <Row label="Total savings" value={money(fees.offer.saving)} tone="green" strong />
              )}
            </View>
          ) : waived ? (
            <Row label="Delivery fees waived (coupon)" value={`-${money(fees.total - fees.charged)}`} tone="green" />
          ) : null}
          <Row label="Delivery fees charged" value={money(fees.charged)} />
        </>
      )}
      {m.discount > 0 ? (
        <Row label={m.discountPercent ? `Discount (${m.discountPercent}%)` : 'Discount'} value={`-${money(m.discount)}`} tone="green" />
      ) : null}

      <View style={s.totalRow}>
        <Text style={s.totalLabel}>Total</Text>
        <Text style={s.total}>{money(m.total)}</Text>
      </View>
      {m.priceUpdate ? (
        <Text style={s.muted}>
          Includes the price change of {money(m.priceUpdate.added)} you paid us after ordering (GST {money(m.priceUpdate.gst)} included).
        </Text>
      ) : null}

      {m.gatewayOffer ? (
        <>
          <Row label="Razorpay offer" sub={m.gatewayOffer.name || undefined} value={`-${money(m.gatewayOffer.discount)}`} tone="green" />
          <Row label="You paid" value={money(m.gatewayOffer.amountPaid)} strong />
        </>
      ) : null}

      {m.net ? (
        <View style={s.block}>
          {m.net.rows.length > 0 ? (
            <>
              <Row label="Money sent back to you" value={`-${money(m.net.corrections)}`} tone="green" />
              {m.net.rows.map((c) => (
                <Text key={c.id} style={s.muted}>
                  {money(c.amount)} · {c.reasonLabel}
                  {c.lineName ? ` · ${c.lineName}` : ''} · {c.paid ? `sent back${c.paidAt ? ` on ${dateText(c.paidAt)}` : ''}` : 'on its way'}
                </Text>
              ))}
            </>
          ) : null}
          {m.net.refunded > 0 ? <Row label="Refunded to you" value={`-${money(m.net.refunded)}`} tone="green" /> : null}
          <Row label={m.net.fullyRefunded ? 'Final amount paid (fully refunded)' : 'Final amount paid'} value={money(m.net.finalAmount)} strong />
          {m.net.correctionsOwed > 0 ? (
            <Text style={s.muted}>{money(m.net.correctionsOwed)} of this is approved and on its way back to you.</Text>
          ) : null}
        </View>
      ) : null}

      <ExtraCharges orderId={orderId} m={m} />

      {m.emiLabel ? (
        <View style={s.notice}>
          <Ionicons name="information-circle-outline" size={16} color={colors.ink2} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.noticeTitle}>{m.emiLabel}</Text>
            <Text style={s.noticeBody}>
              Your bank charged the full order amount and converted it into instalments. The interest is charged by your bank,
              not by Autobacs India. If this order is refunded, the bank returns the principal only — interest already billed and
              any cancellation charge set by your bank are not refundable, and refunds take 5–7 business days.
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const dateText = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
};

/** Each extra charge the customer agreed to: Pay now (the server's link) and the receipt once paid. */
function ExtraCharges({ orderId, m }: { orderId: string; m: OrderMoney }) {
  const toast = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  if (!m.extras.length) return null;

  const payNow = async (e: ExtraCharge) => {
    const url = safePayUrl(e.payUrl);
    if (!url) return toast.show({ message: 'This payment link is not available. Please contact us.', tone: 'error' });
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      toast.show({ message: 'Could not open the payment page. Please try again.', tone: 'error' });
    }
  };

  /** The receipt is a private PDF: fetched with the customer's sign-in, then opened with the phone's viewer. */
  const openReceipt = async (e: ExtraCharge) => {
    if (opening) return;
    setOpening(e.id);
    try {
      const bytes = await fetchExtraChargeReceipt(orderId, e.id);
      const file = new File(Paths.cache, `autobacs-receipt-${e.id}.pdf`);
      if (file.exists) file.delete();
      file.create();
      await file.write(bytes);
      await file.preview();
    } catch (err) {
      toast.show({ message: (err as Error)?.message || 'Could not open the receipt. Please try again.', tone: 'error' });
    } finally {
      setOpening(null);
    }
  };

  return (
    <View style={s.block}>
      <Text style={s.overline}>Extra charges</Text>
      {m.extras.map((e) => (
        <View key={e.id} style={{ gap: spacing.xs }}>
          <Row label={e.reason} value={money(e.amount)} strong sub={e.statusLabel || undefined} />
          <View style={s.extraActions}>
            {e.payUrl ? <PremiumButton label="Pay now" icon="card-outline" size="sm" variant="green" onPress={() => payNow(e)} /> : null}
            {e.hasReceipt ? (
              <PremiumButton
                label="Payment receipt"
                icon="download-outline"
                size="sm"
                variant="outline"
                loading={opening === e.id}
                onPress={() => openReceipt(e)}
              />
            ) : null}
          </View>
        </View>
      ))}
      {m.extraTotals && m.extraTotals.extrasPaid > 0 ? <Row label="Total with extras" value={money(m.extraTotals.finalAmount)} strong /> : null}
    </View>
  );
}

/** The delivery address stored on the order. */
export function DeliveryAddressCard({ address }: { address: ShippingAddress | null }) {
  if (!address) return null;
  return (
    <View style={s.card}>
      <View style={s.titleRow}>
        <Ionicons name="location-outline" size={16} color={colors.green} />
        <Text style={s.title}>Delivery address</Text>
      </View>
      <View style={{ gap: 2 }}>
        {address.fullName ? <Text style={s.rowStrong}>{address.fullName}</Text> : null}
        {address.street.map((l, i) => <Text key={i} style={s.addr}>{l}</Text>)}
        {address.cityLine ? <Text style={s.addr}>{address.cityLine}</Text> : null}
        {address.postalCode ? <Text style={s.addr}>{address.postalCode}</Text> : null}
        {address.phone ? <Text style={[s.muted, { marginTop: spacing.xs }]}>{address.phone}</Text> : null}
        {address.alternatePhone ? <Text style={s.muted}>Alt: {address.alternatePhone}</Text> : null}
      </View>
    </View>
  );
}

/** The order's refund: the amount, where it has got to and how it is sent (the server's record). */
export function RefundInfoCard({ refund }: { refund: RefundInfo | null }) {
  if (!refund) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>Refund information</Text>
      <Row label="Refund amount" value={money(refund.amount)} strong />
      {refund.status ? <Row label="Status" value={refundStatusLabel(refund.status)} /> : null}
      {refund.method ? <Row label="Method" value={refundMethodLabel(refund.method)} /> : null}
    </View>
  );
}

/** "Billed to" on a business order: the name and GSTIN exactly as billed. */
export function BilledToCard({ buyer }: { buyer: Buyer | null }) {
  if (!buyer) return null;
  return (
    <View style={s.card}>
      <View style={s.titleRow}>
        <Ionicons name="business-outline" size={16} color={colors.green} />
        <Text style={s.title}>Billed to</Text>
      </View>
      <View style={{ gap: 2 }}>
        {buyer.legalName ? <Text style={s.rowStrong}>{buyer.legalName}</Text> : null}
        {buyer.gstin ? <Text style={s.addr}>GSTIN {buyer.gstin}</Text> : null}
        {buyer.address.map((l, i) => <Text key={i} style={s.addr}>{l}</Text>)}
      </View>
    </View>
  );
}

/** Every status change with its date, reason and notes. Closed until tapped. */
export function OrderTimeline({ rows }: { rows: HistoryRow[] }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <View style={s.card}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={s.timelineHead}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel="Order timeline"
      >
        <Text style={[s.title, { flex: 1 }]}>Order timeline ({rows.length})</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open ? rows.map((r, i) => (
        <View key={r.key} style={s.event}>
          <View style={s.eventRail}>
            <View style={s.eventDot} />
            {i < rows.length - 1 ? <View style={s.eventLine} /> : null}
          </View>
          <View style={s.eventBody}>
            <Text style={s.rowStrong}>{r.label}</Text>
            {r.when ? <Text style={s.muted}>{r.when}</Text> : null}
            {r.reason ? <Text style={s.addr}>Reason: {r.reason}</Text> : null}
            {r.notes ? <Text style={s.addr}>Notes: {r.notes}</Text> : null}
          </View>
        </View>
      )) : null}
    </View>
  );
}

/** "How was your experience with our team?" — delivered orders only, as on the website. */
export function ServiceRatingCard({ orderId, status }: { orderId: string; status: string }) {
  const wanted = ratingWanted(status);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['order-rating', orderId],
    queryFn: ({ signal }) => fetchServiceRating(orderId, signal),
    enabled: wanted && !!orderId,
    retry: false,
  });
  const rating = q.data?.rating ?? null;
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!wanted || !q.data?.rateable) return null;
  const shownStars = stars || rating?.stars || 0;
  const shownComment = comment ?? rating?.comment ?? '';

  const send = async () => {
    if (busy || shownStars < 1) return;
    setBusy(true);
    setError('');
    try {
      await submitServiceRating(orderId, shownStars, shownComment);
      haptic.success();
      setStars(0);
      setComment(null);
      // "Saved" only once the server says so: re-read it.
      await qc.invalidateQueries({ queryKey: ['order-rating', orderId] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.card}>
      <Text style={s.title}>How was your experience with our team?</Text>
      {rating ? <Text style={s.muted}>You rated us {rating.stars}/5. {ratingEditNote(rating)}</Text> : null}
      {rating?.locked ? null : (
        <>
          <View style={s.stars} accessibilityRole="radiogroup">
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                onPress={() => setStars(n)}
                hitSlop={4}
                accessibilityRole="radio"
                accessibilityState={{ selected: shownStars === n }}
                accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}
              >
                <Ionicons name={shownStars >= n ? 'star' : 'star-outline'} size={32} color={shownStars >= n ? colors.star : colors.chrome} />
              </Pressable>
            ))}
            <Text style={s.muted}>{STAR_LABELS[shownStars] ?? ''}</Text>
          </View>
          <TextInput
            value={shownComment}
            onChangeText={setComment}
            style={s.input}
            placeholder="Was our team helpful, quick and clear? (optional)"
            placeholderTextColor={colors.muted}
            selectionColor={colors.green}
            multiline
            maxLength={RATING_COMMENT_MAX}
            accessibilityLabel="Anything to add about our service"
          />
          {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
          <PremiumButton
            label={busy ? 'Sending…' : rating ? 'Update my rating' : 'Send my rating'}
            onPress={send}
            loading={busy}
            disabled={shownStars < 1}
            full
          />
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  overline: { fontFamily: font.semibold, fontSize: fs(11.5), letterSpacing: 0.8, textTransform: 'uppercase', color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  rowLabel: { ...type.small, color: colors.muted },
  rowValue: { ...type.small, color: colors.ink2 },
  rowStrong: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  green: { color: colors.green },
  struck: { color: colors.muted, textDecorationLine: 'line-through' },
  muted: { ...type.caption, color: colors.muted },
  addr: { ...type.small, color: colors.ink2 },
  savings: { gap: 4, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.greenFaint },
  totalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.md, marginTop: spacing.xs,
  },
  totalLabel: { ...type.h3 },
  total: { fontFamily: font.heading, fontSize: fs(17), color: colors.ink },
  block: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.md, marginTop: spacing.xs },
  extraActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  notice: {
    flexDirection: 'row', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md,
    backgroundColor: colors.goldSoft, marginTop: spacing.xs,
  },
  noticeTitle: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.ink },
  noticeBody: { ...type.caption, color: colors.ink2, lineHeight: fs(17) },
  timelineHead: { flexDirection: 'row', alignItems: 'center', minHeight: 28 },
  event: { flexDirection: 'row', gap: spacing.md },
  eventRail: { width: 10, alignItems: 'center', paddingTop: 6 },
  eventDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.green },
  eventLine: { flex: 1, width: 2, marginTop: 4, backgroundColor: colors.line },
  eventBody: { flex: 1, gap: 2, paddingBottom: spacing.md },
  stars: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  input: {
    minHeight: 76, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(14), color: colors.ink, textAlignVertical: 'top',
  },
  error: { fontFamily: font.medium, fontSize: fs(13), color: colors.red },
});
