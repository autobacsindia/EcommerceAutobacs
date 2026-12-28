/**
 * One support request: the conversation with our team, and a reply box.
 * Only the customer's own requests open (the server checks the email); our
 * internal notes are never sent to the app. A reply shows only after the server
 * saved it — the thread is re-read, never guessed.
 */
import { useState } from 'react';
import { RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchTicket, replyToTicket } from '../../src/api/support';
import { canReply, ticketStatus } from '../../src/account/supportRules';
import { MESSAGE_MAX, replyProblem } from '../../src/account/formRules';
import { shortDateTime } from '../../src/account/format';
import { Pill, SignedIn } from '../../src/account/AccountParts';
import { colors, font, fs, radius, spacing, type } from '../../src/theme';
import { ErrorState, ListSkeleton, PremiumButton, haptic, useToast } from '../../src/ui';
import { KeyboardPage } from '../../src/ui/KeyboardPage';
import { Text } from '../../src/ui/selectable';

export default function TicketScreen() {
  const { reference } = useLocalSearchParams<{ reference: string }>();
  const ref = String(reference ?? '');
  return (
    <SignedIn next={`/support/${ref}`} title="Sign in to see this request">
      {() => <TicketBody reference={ref} />}
    </SignedIn>
  );
}

function TicketBody({ reference }: { reference: string }) {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['support-ticket', reference], queryFn: ({ signal }) => fetchTicket(reference, signal) });
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (q.isPending) return <View style={s.page}><ListSkeleton /></View>;
  if (q.isError) return <View style={s.page}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;
  const { ticket, messages } = q.data;
  const st = ticketStatus(ticket.status);

  const send = async () => {
    if (busy) return;
    const problem = replyProblem(reply);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await replyToTicket(reference, reply);
      haptic.success();
      setReply('');
      toast.show({ message: 'Reply sent', tone: 'success' });
      await qc.invalidateQueries({ queryKey: ['support-ticket', reference] });
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Your reply did not go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: ticket.reference }} />
      <KeyboardPage
        style={s.page}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }} tintColor={colors.green} />}
      >
        <Text style={s.subject}>{ticket.subject}</Text>
        <View style={{ marginTop: spacing.sm, marginBottom: spacing.lg }}><Pill text={st.label} tone={st.tone} /></View>

        {messages.map((m, i) => (
          <View key={`${m.at}-${i}`} style={[s.bubble, m.fromUs ? s.fromUs : s.fromMe]}>
            <Text style={s.author}>{m.author} · {shortDateTime(m.at)}</Text>
            <Text style={s.text} selectable>{m.body || ' '}</Text>
            {m.attachmentCount > 0 && (
              <Text style={s.attach}>{m.attachmentCount} attachment{m.attachmentCount === 1 ? '' : 's'} (sent by email)</Text>
            )}
          </View>
        ))}

        {canReply(ticket.status) ? (
          <View style={{ marginTop: spacing.lg }}>
            <Text style={s.label}>Your reply</Text>
            <TextInput
              value={reply}
              onChangeText={(t) => { setReply(t); if (error) setError(''); }}
              style={s.input}
              multiline
              textAlignVertical="top"
              maxLength={MESSAGE_MAX}
              placeholder="Write your reply…"
              placeholderTextColor={colors.steel}
              selectionColor={colors.green}
              accessibilityLabel="Your reply"
            />
            {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
            <PremiumButton label="Send reply" variant="green" onPress={send} loading={busy} disabled={busy} style={{ marginTop: spacing.md }} full />
          </View>
        ) : (
          <Text style={s.closed}>This request is closed. To ask something new, send us a new message from Help and support.</Text>
        )}
      </KeyboardPage>
    </>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  subject: { ...type.h2, color: colors.ink },
  bubble: { borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm, maxWidth: '92%' },
  fromUs: { backgroundColor: colors.card, alignSelf: 'flex-start', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  fromMe: { backgroundColor: colors.greenSoft, alignSelf: 'flex-end' },
  author: { ...type.caption, color: colors.muted, marginBottom: 4 },
  text: { ...type.body, color: colors.ink },
  attach: { ...type.caption, color: colors.muted, marginTop: 4 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  input: {
    minHeight: 110, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
  closed: { ...type.small, color: colors.muted, marginTop: spacing.lg },
});
