/**
 * Account → Help & support: call / WhatsApp / email us (as before), send us a
 * message, and — signed in — the customer's own support requests, each
 * openable to read and reply. The app twin of the website's /support page.
 */
import { useCallback } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchMyTickets } from '../../src/api/support';
import { supportHoursLabel } from '../../src/account/supportHours';
import { ticketStatus } from '../../src/account/supportRules';
import { shortDate } from '../../src/account/format';
import { GroupTitle, LinkRow, Panel, Pill } from '../../src/account/AccountParts';
import { SUPPORT_EMAIL, SUPPORT_PHONE, WHATSAPP_URL } from '../../src/support';
import { useApp } from '../../src/store';
import { colors, font, fs, radius, spacing, type } from '../../src/theme';
import { ErrorState, PremiumButton, PressScale, StripeLoader } from '../../src/ui';
import { Text } from '../../src/ui/selectable';

export default function SupportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { customer } = useApp();
  const open = (url: string) => Linking.openURL(url).catch(() => {});

  const tickets = useQuery({
    queryKey: ['support-tickets'],
    enabled: !!customer,
    queryFn: ({ signal }) => fetchMyTickets(signal),
  });
  // Coming back from a reply or a new message: show the latest status.
  useFocusEffect(useCallback(() => {
    if (customer) void tickets.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.id]));

  return (
    <ScrollView
      style={s.page}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}
      refreshControl={customer ? <RefreshControl refreshing={tickets.isRefetching} onRefresh={() => { void tickets.refetch(); }} tintColor={colors.green} /> : undefined}
    >
      <Text style={s.lead}>Our team is here {supportHoursLabel()}.</Text>
      <PremiumButton label="Send us a message" variant="green" icon="chatbox-ellipses-outline" onPress={() => router.push('/support/new')} full />

      <GroupTitle>TALK TO US</GroupTitle>
      <View style={s.group}>
        <LinkRow icon="call-outline" label="Call us" detail={SUPPORT_PHONE} onPress={() => open(`tel:${SUPPORT_PHONE}`)} />
        <LinkRow icon="logo-whatsapp" label="WhatsApp a specialist" onPress={() => open(WHATSAPP_URL)} />
        <LinkRow icon="mail-outline" label="Email support" detail={SUPPORT_EMAIL} onPress={() => open(`mailto:${SUPPORT_EMAIL}`)} />
        <LinkRow icon="calendar-outline" label="Book a consultation" detail="A specialist plans the right upgrades for your car" onPress={() => router.push('/consultation')} last />
      </View>

      <GroupTitle>YOUR REQUESTS</GroupTitle>
      {!customer ? (
        <Panel>
          <Text style={s.body}>Sign in to see the messages you have sent us and our replies.</Text>
          <PremiumButton label="Sign in" variant="outline" size="sm" onPress={() => router.push('/login?next=/support')} style={{ marginTop: spacing.md, alignSelf: 'flex-start' }} />
        </Panel>
      ) : tickets.isPending ? (
        <StripeLoader />
      ) : tickets.isError ? (
        <ErrorState error={tickets.error} onRetry={() => tickets.refetch()} />
      ) : !tickets.data.length ? (
        <Panel><Text style={s.body}>No requests yet. When you send us a message, it shows here with our replies.</Text></Panel>
      ) : (
        <View style={s.group}>
          {tickets.data.map((t, i) => {
            const st = ticketStatus(t.status);
            return (
              <PressScale
                key={t.reference}
                onPress={() => router.push({ pathname: '/support/[reference]', params: { reference: t.reference } })}
                haptic="selection"
                scaleTo={0.985}
                style={[s.ticket, i < tickets.data.length - 1 && s.ticketBorder]}
                accessibilityLabel={`${t.subject}, ${st.label}`}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={s.subject} numberOfLines={1}>{t.subject}</Text>
                  <Text style={s.meta}>{t.reference} · {shortDate(t.lastMessageAt)}</Text>
                </View>
                <Pill text={st.label} tone={st.tone} />
              </PressScale>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  lead: { ...type.body, color: colors.muted, marginBottom: spacing.md },
  body: { ...type.body, color: colors.ink2 },
  group: { backgroundColor: colors.card, borderRadius: radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  ticket: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg },
  ticketBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  subject: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  meta: { ...type.caption, color: colors.muted },
});
