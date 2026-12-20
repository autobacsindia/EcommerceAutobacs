/**
 * One customer WhatsApp chat (RV web /team/whatsapp-chats → ChatView): who it is
 * (call, the sales lead), whose chat it is (the GTM head / admin can move it),
 * the AI's status (pause / give back, welcome reply, countdown), hide / show,
 * the messages, and the reply box (src/chats/ReplyBox — every send is a real
 * customer message; see the rules there).
 *
 * RV web gets new messages live and polls every 60 s as a backup; the phone has
 * no live stream, so it checks every 10 s while this screen is in front and
 * stops when it is not. Opens at the newest message; a new one scrolls into view
 * unless the person scrolled up to read older ones.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Linking, Pressable, ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, gtmApi, type ChatDetail } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { CHAT_POLL_MS, SALES_INBOX_KEY, SUMMARY_POLL_MS, WA_LISTS_KEY, WA_PEOPLE_KEY, WA_SUMMARY_KEY, waChatKey } from '../../src/chats/keys';
import { ChatBubble } from '../../src/chats/ChatBubble';
import { ReplyBox } from '../../src/chats/ReplyBox';
import { formatWhen } from '../../src/lib/dates';
import { dialable } from '../../src/lib/format';
import { loaded } from '../../src/lib/queryState';
import { aiTimingLine, firstReplyLine, groupByDay, pauseButton, type ReplyStyle } from '../../src/lib/whatsapp';
import { SALES_ACTIVITY_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ComingSoon, ErrorState, Screen, T } from '../../src/ui';
import { DetailSkeleton } from '../../src/ui/kit';
import { FilterChip } from '../../src/ui/premium';
import { useScreenFocused } from '../../src/ui/useScreenFocused';

const NEAR_BOTTOM_PX = 120;

function Banner({ tone, icon, text }: { tone: 'info' | 'warn' | 'bad'; icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const fg = tone === 'info' ? colors.info : tone === 'warn' ? colors.warn : colors.bad;
  const bg = tone === 'info' ? colors.infoSoft : tone === 'warn' ? colors.warnSoft : colors.badSoft;
  return (
    <View style={{ flexDirection: 'row', gap: 8, backgroundColor: bg, borderRadius: 10, padding: 10 }}>
      <Ionicons name={icon} size={16} color={fg} style={{ marginTop: 2 }} />
      <T kind="small" style={{ color: fg, flex: 1 }}>{text}</T>
    </View>
  );
}

/** Whose chat this is; the GTM head / admin can move it (the server's canMove). */
function Owner({ chat, onError }: { chat: ChatDetail; onError: (m: string) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const people = useQuery({ queryKey: WA_PEOPLE_KEY, queryFn: () => gtmApi.chatPeople(), enabled: !!chat.canMove && open, staleTime: 5 * 60_000 });
  const move = useMutation({
    mutationFn: (userId: string) => gtmApi.moveChat(chat.phone, userId),
    meta: { haptic: true },
    onSuccess: (res) => {
      onError('');
      setOpen(false);
      qc.setQueryData(waChatKey(chat.phone), res);
      void qc.invalidateQueries({ queryKey: WA_LISTS_KEY });
      void qc.invalidateQueries({ queryKey: SALES_INBOX_KEY });
    },
    onError: (e) => onError(errorMessage(e)),
  });
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
        <T kind="small">Owner: <T kind="label">{chat.owner?.name || 'nobody yet'}</T></T>
        {chat.canMove ? <Button label={open ? 'Cancel' : 'Move to…'} variant="ghost" onPress={() => setOpen((v) => !v)} disabled={move.isPending} /> : null}
      </View>
      {open ? (
        people.isPending ? <T kind="caption">Loading the team…</T>
          : people.error ? <T kind="caption" style={{ color: colors.bad }}>{errorMessage(people.error)}</T>
            : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {(people.data ?? []).filter((p) => p.userId !== chat.owner?.id).map((p) => (
                  <FilterChip key={p.userId} label={`${p.name}${p.head ? ' (head)' : ''}`} on={false} onPress={() => { if (!move.isPending) move.mutate(p.userId); }} />
                ))}
              </View>
            )
      ) : null}
    </View>
  );
}

export default function WhatsAppChat() {
  const phone = String(useLocalSearchParams<{ phone: string }>().phone ?? '');
  const qc = useQueryClient();
  const access = useAccess();
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: waChatKey(phone) }));
  const [error, setError] = useState('');
  const [confirmHide, setConfirmHide] = useState(false);

  const summary = useQuery({ queryKey: WA_SUMMARY_KEY, queryFn: () => gtmApi.chatSummary(), refetchInterval: focused ? SUMMARY_POLL_MS : false });
  const q = useQuery({ queryKey: waChatKey(phone), queryFn: () => gtmApi.chat(phone), enabled: !!phone, refetchInterval: focused ? CHAT_POLL_MS : false });

  const afterChange = (res: ChatDetail) => {
    setError('');
    qc.setQueryData(waChatKey(phone), res);
    void qc.invalidateQueries({ queryKey: WA_LISTS_KEY });
    void qc.invalidateQueries({ queryKey: WA_SUMMARY_KEY });
    void qc.invalidateQueries({ queryKey: SALES_INBOX_KEY });
  };
  const toggle = useMutation({
    mutationFn: (action: 'pause' | 'resume') => gtmApi.pauseChat(phone, action),
    meta: { haptic: true },
    onSuccess: afterChange,
    onError: (e) => setError(errorMessage(e)),
  });
  const hide = useMutation({
    mutationFn: (action: 'hide' | 'unhide') => gtmApi.hideChat(phone, action),
    meta: { haptic: true },
    onSuccess: (res) => { setConfirmHide(false); afterChange(res); },
    onError: (e) => setError(errorMessage(e)),
  });

  const chat = q.data;
  const name = summary.data?.assistantName || 'The assistant';
  const style: ReplyStyle = summary.data?.style ?? 'every_message';
  // AI off (owner 2026-12-17): no pause button and no AI notes — nothing automatic writes to customers.
  const aiOff = summary.data?.mode === 'off';
  const firstReplyStyle = style === 'first_reply';

  // A one-second tick only while a countdown is on screen.
  const replyAt = chat?.ai?.replyAt ?? null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const counting = !!replyAt && new Date(replyAt).getTime() > nowMs;
  useEffect(() => {
    if (!counting) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting, replyAt]);

  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const stick = useRef(true);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentSize, contentOffset, layoutMeasurement } = e.nativeEvent;
    stick.current = contentSize.height - contentOffset.y - layoutMeasurement.height <= NEAR_BOTTOM_PX;
  };

  const v = loaded(q);
  if (v.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'WhatsApp chat' }} /><DetailSkeleton /></Screen>;
  if (v.kind === 'failed') {
    const err = v.error;
    if (err instanceof ApiError && err.notAvailable) return <Screen><ComingSoon what="WhatsApp chats" /></Screen>;
    return <Screen><ErrorState message={err instanceof ApiError && err.status === 404 ? 'This chat was not found.' : errorMessage(err)} onRetry={() => void q.refetch()} /></Screen>;
  }
  const c = v.data;
  const welcome = aiOff ? null : firstReplyLine(c.firstReply, name, formatWhen);
  const aiLine = firstReplyStyle || aiOff ? null : aiTimingLine(c.ai, name, nowMs, formatWhen);
  const pause = pauseButton(c, style, aiOff, name);
  const tel = dialable(c.phone);
  const groups = groupByDay(c.messages);

  return (
    <Screen scroll={false} edges={['bottom']}>
      <Stack.Screen options={{ title: c.name || c.phone }} />
      <ScrollView
        ref={scroller}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={100}
        onContentSizeChange={() => { if (stick.current) scroller.current?.scrollToEnd({ animated: false }); }}
        // The page shrinks when the keyboard opens: keep the newest message in sight above the reply box.
        onLayout={() => { if (stick.current) scroller.current?.scrollToEnd({ animated: false }); }}
      >
        <Card style={{ gap: 6 }}>
          <T kind="bodyBold">{c.name || 'Customer'}</T>
          {tel ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Call ${c.phone}`}
              onPress={() => {
                // Counted for today's target, as RV web counts the tap (the server dedupes).
                gtmApi.noteCallTap('whatsapp', c.phone).then(() => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }), () => undefined);
                void Linking.openURL(`tel:${tel}`);
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Ionicons name="call-outline" size={15} color={colors.info} />
              <T kind="small" style={{ color: colors.info }}>{c.phone}</T>
            </Pressable>
          ) : null}
          {c.lead ? (
            <Pressable
              disabled={!access.websiteLeads}
              onPress={() => router.push({ pathname: '/leads/[id]', params: { id: c.lead!.id } })}
              accessibilityRole="link"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Ionicons name="person-outline" size={15} color={colors.muted} />
              <T kind="small" style={{ flex: 1 }}>
                Lead: {c.lead.name || 'no name'} · {c.lead.status}{c.lead.owner ? ` · ${c.lead.owner.name}` : ' · nobody following up'}
              </T>
              {access.websiteLeads ? <Ionicons name="chevron-forward" size={15} color={colors.muted} /> : null}
            </Pressable>
          ) : <T kind="small">No sales lead for this number yet.</T>}
          <Owner chat={c} onError={setError} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {pause ? (
              <Button label={pause.label} icon={pause.action === 'pause' ? 'pause' : 'play'} loading={toggle.isPending} onPress={() => toggle.mutate(pause.action)} />
            ) : null}
            {c.canHide && !c.hidden && !confirmHide ? <Button label="Hide chat" icon="eye-off-outline" onPress={() => setConfirmHide(true)} /> : null}
          </View>
        </Card>

        {confirmHide && !c.hidden ? (
          <Card style={{ gap: spacing.sm }}>
            <T kind="small">Hide this chat from the list for everyone? Nothing is deleted, and it comes back by itself when the customer writes again.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Cancel" onPress={() => setConfirmHide(false)} disabled={hide.isPending} style={{ flex: 1 }} />
              <Button label="Hide" variant="primary" loading={hide.isPending} onPress={() => hide.mutate('hide')} style={{ flex: 1 }} />
            </View>
          </Card>
        ) : null}
        {c.hidden ? (
          <Card style={{ gap: spacing.sm }}>
            <T kind="small">
              Hidden from the list{c.hidden.byName ? ` by ${c.hidden.byName}` : ''}, {formatWhen(c.hidden.at)}. It comes back when the customer writes again.
            </T>
            {c.canHide ? <Button label="Show in the list again" loading={hide.isPending} onPress={() => hide.mutate('unhide')} /> : null}
          </Card>
        ) : null}

        {firstReplyStyle && welcome ? <Banner tone="info" icon="hardware-chip-outline" text={welcome} /> : null}
        {aiLine && !c.paused ? <Banner tone="info" icon="hardware-chip-outline" text={aiLine} /> : null}
        {c.paused && !firstReplyStyle && !aiOff ? (
          <Banner tone="warn" icon="alert-circle-outline" text={
            `${name} is paused on this chat${c.handoff ? `: ${c.handoff.label}.` : '.'}${c.handoff?.summary ? ` ${c.handoff.summary}` : ''} Reply below. Give the chat back when you are done.${aiLine ? ` ${aiLine}` : ''}`
          } />
        ) : null}
        {error ? <Banner tone="bad" icon="alert-circle-outline" text={error} /> : null}
        {q.error ? <T kind="caption" style={{ color: colors.warn }}>Could not refresh: {errorMessage(q.error)} Showing what was loaded.</T> : null}

        {!c.messages.length ? <T kind="small">No messages yet.</T> : null}
        {groups.map((g) => (
          <View key={g.day || 'unknown'} style={{ gap: 6 }}>
            {g.label ? (
              <View style={{ alignSelf: 'center', backgroundColor: colors.card, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3, marginVertical: 4 }}>
                <T kind="caption">{g.label}</T>
              </View>
            ) : null}
            {g.items.map(({ m, first }) => <ChatBubble key={m.id} m={m} phone={c.phone} assistantName={name} showSender={first} />)}
          </View>
        ))}
      </ScrollView>
      <ScrollView
        style={{ maxHeight: '55%', flexGrow: 0, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}
        contentContainerStyle={{ padding: spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
        <ReplyBox key={c.phone} chat={c} />
      </ScrollView>
    </Screen>
  );
}
