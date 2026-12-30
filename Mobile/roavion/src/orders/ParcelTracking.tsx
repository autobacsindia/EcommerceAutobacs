/**
 * "Track your parcel" on the order page: every parcel of the order with its
 * courier, tracking number, expected date and the courier's steps, plus what
 * has not shipped yet.
 *
 * Additive and display only. If the parcels cannot be loaded the card is not
 * shown and the rest of the order page is unaffected. "Track with courier"
 * opens the courier's own page inside the app.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { useQuery } from '@tanstack/react-query';
import { fetchOrderParcels, type OrderDetail } from '../api/account';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton, useToast } from '../ui';
import { legacyParcel, parcelContents, parcelDateLine, parcelStatusText, stepTime, type Parcel, type ParcelStatus } from './parcels';
import { Text } from '../ui/selectable';

const STATUS_ICON: Record<ParcelStatus, React.ComponentProps<typeof Ionicons>['name']> = {
  packed: 'time-outline',
  shipped: 'car-outline',
  delivered: 'checkmark-circle',
};

/** Statuses where a parcel can exist. Before that there is nothing to track. */
const TRACKABLE = ['processing', 'shipped', 'delivered', 'returned'];

export function ParcelTracking({ order }: { order: OrderDetail }) {
  const toast = useToast();
  const [opening, setOpening] = useState<string | null>(null);
  const wanted = TRACKABLE.includes(order.status.toLowerCase());
  const query = useQuery({
    queryKey: ['order', order.id, 'parcels'],
    queryFn: ({ signal }) => fetchOrderParcels(order.id, signal),
    enabled: wanted,
  });

  if (!wanted) return null;
  const view = query.data;
  const fallback = legacyParcel({ status: order.status, deliveredAt: order.deliveredAt, ...order.tracking });
  const parcels: Parcel[] = view?.parcels.length ? view.parcels : fallback ? [fallback] : [];
  // Nothing has been packed yet: the progress line above already says "Processing".
  if (!parcels.length) return null;

  const names: Record<string, string> = {};
  for (const item of order.items) if (item.itemId) names[item.itemId] = item.name;
  const many = parcels.length > 1;
  const remaining = view?.remaining ?? [];

  const open = async (parcel: Parcel) => {
    if (opening || !parcel.trackingUrl) return;
    setOpening(parcel.id);
    try {
      await WebBrowser.openBrowserAsync(parcel.trackingUrl);
    } catch {
      toast.show({ message: 'Could not open the courier page. Please try again.', tone: 'error' });
    } finally {
      setOpening(null);
    }
  };

  return (
    <View style={s.card}>
      <View style={s.headRow}>
        <Text style={s.title}>{many ? 'Your parcels' : 'Track your parcel'}</Text>
        {many && view?.label ? <Text style={s.summary}>{view.label}</Text> : null}
      </View>
      {many ? (
        <Text style={s.muted}>
          This order is arriving in {parcels.length} separate parcels. Each one has its own tracking, so they may not arrive on the same day.
        </Text>
      ) : null}

      {parcels.map((p, i) => {
        const dateLine = parcelDateLine(p);
        const contents = many ? parcelContents(p, names) : [];
        return (
          <View key={p.id || i} style={[s.parcel, i > 0 && s.parcelDivider]}>
            <View style={s.headRow}>
              {many ? <Text style={s.parcelName}>Parcel {i + 1} of {parcels.length}</Text> : null}
              <View style={s.status}>
                <Ionicons name={STATUS_ICON[p.status]} size={15} color={p.status === 'packed' ? colors.muted : colors.green} />
                <Text style={[s.statusText, p.status === 'packed' && { color: colors.muted }]}>{parcelStatusText(p.status)}</Text>
              </View>
            </View>

            {contents.map((c) => (
              <View key={c.key} style={s.row}>
                <Ionicons name="cube-outline" size={14} color={colors.muted} />
                <Text style={s.rowText}>{c.label}</Text>
              </View>
            ))}

            {p.trackingNumber ? (
              <View style={s.numberBox}>
                <Text style={s.muted}>{p.courier ? `${p.courier} tracking number` : 'Tracking number'}</Text>
                {/* Selectable, so the customer can press and hold to copy it. */}
                <Text style={s.number} selectable accessibilityLabel={`Tracking number ${p.trackingNumber}`}>{p.trackingNumber}</Text>
              </View>
            ) : null}

            {dateLine ? <Text style={[s.date, p.status === 'delivered' && { color: colors.green }]}>{dateLine}</Text> : null}

            {p.status === 'shipped' && p.steps.length > 0 ? (
              <View style={s.steps} accessibilityLabel="Parcel updates">
                {p.steps.map((step, n) => (
                  <View key={`${step.at}-${n}`} style={s.step}>
                    <View style={[s.stepDot, n === 0 && s.stepDotOn]} />
                    <View style={{ flex: 1 }}>
                      <Text style={[s.stepText, n > 0 && { color: colors.muted }]}>
                        {step.text}{step.note ? ` · ${step.note}` : ''}
                      </Text>
                      <Text style={s.muted}>{stepTime(step.at)}</Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {p.trackingUrl && p.status !== 'packed' ? (
              <PremiumButton
                // A long courier name (shown above) would be cut on the button.
                label={p.courier && p.courier.length <= 16 ? `Track with ${p.courier}` : 'Track with the courier'}
                accessibilityLabel={`Track with ${p.courier || 'the courier'}`}
                icon="navigate-outline"
                variant="outline"
                size="sm"
                loading={opening === p.id}
                onPress={() => open(p)}
                full
              />
            ) : null}
          </View>
        );
      })}

      {remaining.length > 0 ? (
        <View style={s.notYet}>
          <Text style={s.parcelName}>Not shipped yet</Text>
          {remaining.map((r) => (
            <View key={r.key} style={s.row}>
              <Ionicons name="time-outline" size={14} color={colors.muted} />
              <Text style={s.rowText}>{r.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    padding: spacing.lg, gap: spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, flexWrap: 'wrap' },
  title: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  summary: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.green },
  muted: { ...type.caption, color: colors.muted },
  parcel: { gap: spacing.sm },
  parcelDivider: { paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  parcelName: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.ink },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusText: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowText: { flex: 1, fontFamily: font.regular, fontSize: fs(13.5), color: colors.ink2 },
  numberBox: { gap: 2, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.page },
  number: { fontFamily: font.bold, fontSize: fs(16), letterSpacing: 0.5, color: colors.ink },
  date: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink },
  steps: { gap: spacing.sm, paddingLeft: 2 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  stepDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5, backgroundColor: colors.line },
  stepDotOn: { backgroundColor: colors.green },
  stepText: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink },
  notYet: {
    gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line,
  },
});
