/**
 * Track a parcel by its tracking number, inside the app (it used to open the
 * website's /track page). Works signed out too, like the website. The server
 * answers with the status, the courier's scans and the destination town only.
 */
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field } from '../src/account/AuthShell';
import { Panel, Pill } from '../src/account/AccountParts';
import { shortDate, shortDateTime } from '../src/account/format';
import { trackByNumber } from '../src/api/tracking';
import { trackErrorMessage, trackingNumberProblem, type TrackResult } from '../src/orders/trackRules';
import { orderStatus } from '../src/orders/orderStatus';
import { OrderMoment } from '../src/orders/OrderMoment';
import { ShipsFrom } from '../src/orders/ShipsFrom';
import { colors, font, fs, spacing, type } from '../src/theme';
import { PremiumButton } from '../src/ui';
import { KeyboardPage } from '../src/ui/KeyboardPage';
import { Text } from '../src/ui/selectable';

export default function TrackScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ number?: string }>();
  const [number, setNumber] = useState(String(params.number ?? ''));
  const [problem, setProblem] = useState('');
  const lookup = useMutation({ mutationFn: (n: string) => trackByNumber(n) });

  const submit = () => {
    const p = trackingNumberProblem(number);
    setProblem(p);
    if (p || lookup.isPending) return;
    lookup.mutate(number.trim());
  };

  return (
    <KeyboardPage style={s.page} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      <Text style={s.lead}>Enter the tracking number from your shipping email or WhatsApp message.</Text>
      <Field
        label="Tracking number"
        icon="cube-outline"
        value={number}
        onChangeText={(t) => { setNumber(t); if (problem) setProblem(''); }}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={30}
        returnKeyType="search"
        onSubmitEditing={submit}
      />
      {problem ? <Text style={s.error}>{problem}</Text> : null}
      <PremiumButton label={lookup.isPending ? 'Looking up…' : 'Track'} variant="green" icon="search" onPress={submit} loading={lookup.isPending} disabled={lookup.isPending} full />

      {lookup.isError ? <Text style={[s.error, { marginTop: spacing.lg }]} accessibilityLiveRegion="polite">{trackErrorMessage(lookup.error as { status?: number; message?: string })}</Text> : null}
      {lookup.data && !lookup.isPending ? <Result r={lookup.data} /> : null}
    </KeyboardPage>
  );
}

function Result({ r }: { r: TrackResult }) {
  const st = orderStatus(r.status);
  return (
    <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
      {r.moment ? <OrderMoment orderId={`track-${r.trackingNumber}`} moment={r.moment} shipped={r.status === 'shipped' || r.status === 'delivered'} /> : null}
      <Panel>
        <View style={s.rowBetween}>
          <Text style={s.overline}>{r.orderNumber ? `ORDER ${r.orderNumber}` : 'YOUR PARCEL'}</Text>
          <Pill text={st.status.label} tone={st.status.tone === 'amber' ? 'gold' : st.status.tone} />
        </View>
        <Text style={s.number}>{r.trackingNumber}</Text>
        {r.courier ? <Text style={s.body}>Courier: {r.courier}</Text> : null}
        {r.destination ? <Text style={s.body}>Going to: {r.destination}</Text> : null}
        <Text style={s.body}>
          {r.deliveredAt
            ? `Delivered on ${shortDate(r.deliveredAt)}`
            : r.estimatedDelivery
              ? `Expected by ${shortDate(r.estimatedDelivery)}`
              : 'The delivery date is confirmed once it ships.'}
        </Text>
        <ShipsFrom info={r.shipsFrom} style={{ marginTop: spacing.sm }} />
        {r.courierUrl ? (
          <PremiumButton label="Open on the courier's website" variant="outline" size="sm" icon="open-outline" onPress={() => Linking.openURL(r.courierUrl).catch(() => {})} style={{ marginTop: spacing.md, alignSelf: 'flex-start' }} />
        ) : null}
      </Panel>

      {r.events.length ? (
        <Panel>
          <Text style={[s.overline, { marginBottom: spacing.sm }]}>UPDATES</Text>
          {r.events.map((e, i) => (
            <View key={`${e.at}-${i}`} style={s.event}>
              <Ionicons name={i === 0 ? 'radio-button-on' : 'ellipse-outline'} size={14} color={i === 0 ? colors.green : colors.chrome} style={{ marginTop: 3 }} />
              <View style={{ flex: 1 }}>
                <Text style={s.eventTitle}>{e.description || e.status || 'Update'}</Text>
                <Text style={s.eventMeta}>{[e.location, shortDateTime(e.at)].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          ))}
        </Panel>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  lead: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  error: { ...type.small, color: colors.red, marginTop: -spacing.sm, marginBottom: spacing.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  overline: { ...type.overline, color: colors.muted },
  number: { fontFamily: font.bold, fontSize: fs(17), color: colors.ink, marginTop: spacing.xs, marginBottom: spacing.xs },
  body: { ...type.body, color: colors.ink2, marginTop: 2 },
  event: { flexDirection: 'row', gap: spacing.sm, paddingVertical: spacing.sm },
  eventTitle: { fontFamily: font.medium, fontSize: fs(14), color: colors.ink },
  eventMeta: { ...type.caption, color: colors.muted, marginTop: 2 },
});
