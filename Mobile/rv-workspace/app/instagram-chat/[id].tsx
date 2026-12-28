/**
 * One customer Instagram chat (RV web Sales inbox → Instagram → InstagramChatView):
 * who it is, their lead, whose chat it is (the GTM head / admin can move it), pause /
 * give back to the AI, hide / show, the messages, and the reply box. Photos, voice
 * notes and shared posts are looked at in the Instagram app, as on RV web.
 *
 * Checks for new messages every 10 s while this screen is in front, like the
 * WhatsApp chat. Opens at the newest message.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, gtmApi } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { ChatBanner } from '../../src/chats/ChatBanner';
import { InstagramReply } from '../../src/chats/InstagramReply';
import { CHAT_POLL_MS, DM_PEOPLE_KEY, DM_SUMMARY_KEY, dmKey, SALES_INBOX_KEY, SUMMARY_POLL_MS } from '../../src/chats/keys';
import { ResolveCard } from '../../src/leads/Resolve';
import { formatTime, formatWhen } from '../../src/lib/dates';
import { dmBody, modeLine, whoWrote, writtenByAi, type InstagramChat } from '../../src/lib/instagram';
import { loaded } from '../../src/lib/queryState';
import { aiTimingLine, bubbleTone, groupByDay, stateTag, type ChatMessage } from '../../src/lib/whatsapp';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, ComingSoon, ErrorState, Screen, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { FilterChip } from '../../src/ui/premium';
import { useScreenFocused } from '../../src/ui/useScreenFocused';
import { Pressable } from '../../src/ui/selectable';

type Act = { action: 'pause' | 'resume' | 'hide' | 'unhide' } | { action: 'owner'; userId: string };
const NEAR_BOTTOM_PX = 120;
const TONE = {
  in: { bg: colors.card, border: colors.line },
  sent: { bg: colors.greenSoft, border: colors.greenSoft },
  bad: { bg: colors.badSoft, border: colors.bad },
  draft: { bg: colors.warnSoft, border: colors.warn },
} as const;

function Bubble({ m, assistantName, showSender }: { m: ChatMessage; assistantName: string; showSender: boolean }) {
  const mine = m.dir === 'out';
  const look = bubbleTone(m);
  const tag = stateTag(m);
  return (
    <View style={{
      alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', backgroundColor: TONE[look].bg, borderWidth: 1, borderColor: TONE[look].border,
      borderStyle: look === 'draft' ? 'dashed' : 'solid', borderRadius: radius.lg, paddingHorizontal: 10, paddingVertical: 7, gap: 4,
    }}>
      {showSender || tag ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {writtenByAi(m) ? (
            <View style={{ backgroundColor: colors.purple, borderRadius: 4, paddingHorizontal: 5 }} accessibilityLabel="Written by the AI, not by a person">
              <T kind="caption" style={{ color: colors.onPrimary }}>AI</T>
            </View>
          ) : null}
          <T kind="label" style={{ color: colors.muted }}>{whoWrote(m, assistantName)}</T>
          {tag ? <T kind="caption" style={{ color: look === 'bad' ? colors.bad : colors.warn }}>{tag}</T> : null}
        </View>
      ) : null}
      <T selectable style={{ color: look === 'bad' ? colors.bad : colors.ink }}>{dmBody(m)}</T>
      {m.note ? <T kind="caption">{m.note}</T> : null}
      <T kind="caption" style={{ alignSelf: 'flex-end' }}>{formatTime(m.at)}</T>
    </View>
  );
}

/** Whose chat this is; the GTM head / admin can move it (the server's canMove). */
function Owner({ chat, busy, onMove }: { chat: InstagramChat; busy: boolean; onMove: (userId: string) => void }) {
  const [open, setOpen] = useState(false);
  const people = useQuery({ queryKey: DM_PEOPLE_KEY, queryFn: () => gtmApi.dmPeople(), enabled: chat.canMove && open, staleTime: 5 * 60_000 });
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
        <T kind="small">Owner: <T kind="label">{chat.owner?.name || 'nobody yet'}</T></T>
        {chat.canMove ? <Button label={open ? 'Cancel' : 'Move to…'} variant="ghost" onPress={() => setOpen((v) => !v)} disabled={busy} /> : null}
      </View>
      {open && people.isPending ? <T kind="caption">Loading the team…</T> : null}
      {open && people.error ? <T kind="caption" style={{ color: colors.bad }}>{errorMessage(people.error)}</T> : null}
      {open && people.data ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {people.data.filter((p) => p.userId !== chat.owner?.id).map((p) => (
            <FilterChip key={p.userId} label={`${p.name}${p.head ? ' (head)' : ''}`} on={false} onPress={() => { if (!busy) { setOpen(false); onMove(p.userId); } }} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export default function InstagramChatScreen() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const qc = useQueryClient();
  const access = useAccess();
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: dmKey(id) }));
  const [error, setError] = useState('');
  const [confirmHide, setConfirmHide] = useState(false);
  const summary = useQuery({ queryKey: DM_SUMMARY_KEY, queryFn: () => gtmApi.dmSummary(), refetchInterval: focused ? SUMMARY_POLL_MS : false });
  const q = useQuery({ queryKey: dmKey(id), queryFn: () => gtmApi.dm(id), enabled: !!id, refetchInterval: focused ? CHAT_POLL_MS : false });

  // Only the server's copy is ever shown; without one, it is read again.
  const show = (chat: InstagramChat | null) => {
    if (chat) qc.setQueryData(dmKey(id), chat);
    else void qc.invalidateQueries({ queryKey: dmKey(id) });
    void qc.invalidateQueries({ queryKey: SALES_INBOX_KEY });
  };
  const act = useMutation({
    mutationFn: (a: Act) => (a.action === 'owner' ? gtmApi.moveDm(id, a.userId) : gtmApi.dmAction(id, a.action)),
    meta: { haptic: true },
    onSuccess: (chat) => { setError(''); setConfirmHide(false); show(chat); },
    onError: (e) => setError(errorMessage(e)),
  });

  const replyAt = q.data?.ai?.replyAt ?? null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const counting = !!replyAt && new Date(replyAt).getTime() > nowMs;
  useEffect(() => {
    if (!counting) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting, replyAt]);

  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const stick = useRef(true);
  const toEnd = () => { if (stick.current) scroller.current?.scrollToEnd({ animated: false }); };

  const v = loaded(q);
  if (v.kind === 'loading') return <Screen><DetailSkeleton /></Screen>;
  if (v.kind === 'failed') {
    const err = v.error;
    if (err instanceof ApiError && err.notAvailable) return <Screen><ComingSoon what="Instagram chats" /></Screen>;
    return <Screen><ErrorState message={err instanceof ApiError && err.status === 404 ? 'This chat was not found.' : errorMessage(err)} onRetry={() => void q.refetch()} /></Screen>;
  }
  const c = v.data;
  const name = summary.data?.assistantName || 'The AI';
  const off = summary.data?.mode === 'off';
  const line = modeLine(summary.data);
  // The countdown is only true when the AI really sends.
  const aiLine = summary.data?.mode === 'live' ? aiTimingLine(c.ai, name, nowMs, formatWhen) : null;
  const why = c.handoff ? `: ${c.handoff.label}.${c.handoff.summary ? ` ${c.handoff.summary}` : ''}` : '.';

  return (
    <Screen scroll={false} edges={['bottom']}>
      <Stack.Screen options={{ title: c.name || 'Instagram chat' }} />
      <ScrollView
        ref={scroller}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: e }) => { stick.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height <= NEAR_BOTTOM_PX; }}
        onContentSizeChange={toEnd}
        onLayout={toEnd}
      >
        <Card style={{ gap: 6 }}>
          <T kind="bodyBold">{c.name || 'Customer'}</T>
          {c.profileUrl ? (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(c.profileUrl!)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="logo-instagram" size={15} color={colors.info} />
              <T kind="small" style={{ color: colors.info }}>@{c.username} on Instagram</T>
            </Pressable>
          ) : <T kind="small">Instagram has not given us their username yet.</T>}
          {c.lead ? (
            <Pressable accessibilityRole="link" disabled={!access.websiteLeads} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
              onPress={() => router.push({ pathname: '/leads/[id]', params: { id: c.lead!.id } })}>
              <Ionicons name="person-outline" size={15} color={colors.muted} />
              <T kind="small" style={{ flex: 1 }}>Lead: {c.lead.name || 'no name'} · {c.lead.status}</T>
              {access.websiteLeads ? <Ionicons name="chevron-forward" size={15} color={colors.muted} /> : null}
            </Pressable>
          ) : null}
          <Owner chat={c} busy={act.isPending} onMove={(userId) => act.mutate({ action: 'owner', userId })} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {!off && c.reply.allowed ? (
              <Button label={c.paused ? `Give back to ${name}` : 'I’ll handle this (pause AI)'} icon={c.paused ? 'play' : 'pause'} loading={act.isPending}
                onPress={() => act.mutate({ action: c.paused ? 'resume' : 'pause' })} />
            ) : null}
            {c.canHide && !c.hidden && !confirmHide ? <Button label="Hide chat" icon="eye-off-outline" onPress={() => setConfirmHide(true)} /> : null}
          </View>
        </Card>

        <ResolveCard kind="instagram" id={id} resolved={c.resolved} canResolve={c.canResolve} log={c.resolutionLog} lastInboundAt={c.lastInboundAt} refresh={[dmKey(id)]} />
        {confirmHide && !c.hidden ? (
          <Card style={{ gap: spacing.sm }}>
            <T kind="small">Hide this chat from the list for everyone? Nothing is deleted, and it comes back by itself when the customer writes again.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Cancel" onPress={() => setConfirmHide(false)} disabled={act.isPending} style={{ flex: 1 }} />
              <Button label="Hide" variant="primary" loading={act.isPending} onPress={() => act.mutate({ action: 'hide' })} style={{ flex: 1 }} />
            </View>
          </Card>
        ) : null}
        {c.hidden && !c.resolved ? (
          <Card style={{ gap: spacing.sm }}>
            <T kind="small">Hidden from the list{c.hidden.byName ? ` by ${c.hidden.byName}` : ''}. It comes back when the customer writes again.</T>
            {c.canHide ? <Button label="Show in the list again" loading={act.isPending} onPress={() => act.mutate({ action: 'unhide' })} /> : null}
          </Card>
        ) : null}

        {line ? <ChatBanner tone="warn" icon="hardware-chip-outline" text={line} /> : null}
        {c.paused && !off ? (
          <ChatBanner tone="warn" icon="alert-circle-outline" text={`The AI is quiet on this chat${why} Reply below, and give the chat back when you are done.${aiLine ? ` ${aiLine}` : ''}`} />
        ) : null}
        {!c.paused && aiLine ? <ChatBanner tone="info" icon="hardware-chip-outline" text={aiLine} /> : null}
        {!c.paused && c.needsHuman && !line ? <ChatBanner tone="bad" icon="alert-circle-outline" text={`This customer needs a person${why}`} /> : null}
        {error ? <ChatBanner tone="bad" icon="alert-circle-outline" text={error} /> : null}
        {q.error ? <T kind="caption" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}

        {!c.messages.length ? <T kind="small">No messages yet.</T> : null}
        {groupByDay(c.messages).map((g) => (
          <View key={g.day || 'unknown'} style={{ gap: 6 }}>
            {g.label ? <T kind="caption" style={{ alignSelf: 'center', marginVertical: 4 }}>{g.label}</T> : null}
            {g.items.map(({ m, first }) => <Bubble key={m.id} m={m} assistantName={name} showSender={first} />)}
          </View>
        ))}
      </ScrollView>
      <View style={{ padding: spacing.md, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        <InstagramReply key={c.id} chat={c} off={off} onChat={show} />
      </View>
    </Screen>
  );
}
