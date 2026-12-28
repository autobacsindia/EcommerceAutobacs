/**
 * Sprocket, the staff assistant (RV web: /team/sprocket): today's briefing,
 * four quick questions and a chat. Read only — it looks things up; it never
 * changes a record, and every number it says comes from the server's tools.
 *
 * The conversation lives in this screen's memory and on the server (which
 * returns the latest one on open) — nothing is written to the phone's storage
 * or to any log, and the saved read is dropped when the screen closes. A
 * question is sent once and never retried on its own (a retry is a second paid
 * call); leaving the screen stops the answer.
 */
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage, sprocketApi, type SprocketBriefing } from '../src/api';
import { applyEvent, endTurn, MAX_MESSAGE_CHARS, QUICK_ACTIONS, startTurn, streamingText, type ChatState } from '../src/lib/sprocket';
import { SprocketText } from '../src/sprocket/SprocketText';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, Card, ComingSoon, ErrorState, Loading, Screen, T } from '../src/ui';
import { FilterChip } from '../src/ui/premium';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

const KEY = ['sprocket'] as const;
const STATUS_KEY = [...KEY, 'status'] as const;
const BRIEF_KEY = [...KEY, 'briefing'] as const;

function Briefing() {
  const qc = useQueryClient();
  // Never retried on its own: a briefing can be a paid model call.
  const q = useQuery({ queryKey: BRIEF_KEY, queryFn: () => sprocketApi.briefing(), staleTime: 10 * 60_000, retry: 0 });
  const refresh = useMutation({
    mutationFn: () => sprocketApi.refreshBriefing(),
    onSuccess: (data) => {
      qc.setQueryData<SprocketBriefing>(BRIEF_KEY, data);
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
  const busy = q.isPending || refresh.isPending;
  const data = refresh.data ?? q.data;
  return (
    <Card style={{ gap: spacing.sm, backgroundColor: colors.greenSoft, borderColor: colors.greenSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T kind="label" style={{ color: colors.green }}>Today with Sprocket</T>
        {!busy && data?.enabled ? (
          <Pressable onPress={() => refresh.mutate()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Refresh the briefing. Uses one of today's messages.">
            <T kind="label" style={{ color: colors.green }}>Refresh</T>
          </Pressable>
        ) : null}
      </View>
      {busy ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><ActivityIndicator color={colors.green} /><T kind="small">Sprocket is looking at your day…</T></View>
      ) : q.isError && !data ? (
        <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>
      ) : refresh.isError ? (
        <T kind="small" style={{ color: colors.bad }}>{errorMessage(refresh.error)}</T>
      ) : data && 'text' in data ? (
        <SprocketText text={data.text} refs={data.refs} />
      ) : data && 'error' in data ? (
        <T kind="small" style={{ color: colors.warn }}>{data.error}</T>
      ) : data && 'message' in data ? (
        <T kind="small">{data.message}</T>
      ) : null}
      {!busy && data?.enabled ? <T kind="caption">Refresh uses one of today’s messages.</T> : null}
    </Card>
  );
}

function SprocketScreenContent() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: () => sprocketApi.status() });
  // gcTime 0: the saved conversation is not kept on the phone once this screen closes.
  const history = useQuery({ queryKey: [...KEY, 'conversation'], queryFn: () => sprocketApi.conversation(), staleTime: Infinity, gcTime: 0 });

  const [chat, setChat] = useState<ChatState>({ turns: [], conversationId: null, usage: null, off: false });
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const seeded = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  // Seed once from the server's saved conversation; after that this screen's list is the truth.
  useEffect(() => {
    if (seeded.current || !history.data) return;
    seeded.current = true;
    const { conversationId, messages } = history.data;
    setChat((c) => (c.turns.length ? c : { ...c, conversationId, turns: messages }));
  }, [history.data]);

  useEffect(() => () => abort.current?.abort(), []);

  const turnOff = chat.off;
  useEffect(() => {
    if (turnOff) void qc.invalidateQueries({ queryKey: STATUS_KEY });
  }, [turnOff, qc]);

  async function send(text: string) {
    const message = text.trim();
    // The ref (not the state) is the double-press guard: two taps in one frame send one question.
    if (!message || busy.current) return;
    busy.current = true;
    setInput('');
    setSending(true);
    const conversationId = chat.conversationId;
    setChat((c) => startTurn(c, message));
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      await sprocketApi.chat({ message, conversationId }, (e) => setChat((c) => applyEvent(c, e)), ctrl.signal);
      // Ended without done / error: the connection dropped.
      setChat((c) => endTurn(c));
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const fallback = 'Sprocket could not answer just now. Please try again.';
        setChat((c) => endTurn({ ...c, turns: c.turns.map((t, i) => (i === c.turns.length - 1 && t.pending ? { ...t, text: '' } : t)) }, err instanceof ApiError ? err.message : fallback));
      }
    } finally {
      busy.current = false;
      setSending(false);
      abort.current = null;
    }
  }

  async function rate(index: number, value: 'up' | 'down') {
    const turn = chat.turns[index];
    const conversationId = chat.conversationId;
    if (!turn?.id || !conversationId) return;
    const before = turn.feedback ?? null;
    const next = before === value ? null : value;
    const set = (feedback: 'up' | 'down' | null) => setChat((c) => ({ ...c, turns: c.turns.map((t, i) => (i === index ? { ...t, feedback } : t)) }));
    // A thumb is not a record anyone acts on, so it shows at once (as on RV web) and goes back if the server refuses.
    set(next);
    try {
      await sprocketApi.feedback(conversationId, turn.id, next);
    } catch {
      set(before);
    }
  }

  if (status.isPending) return <Screen><Loading label="Loading…" /></Screen>;
  if (status.error) {
    if (status.error instanceof ApiError && status.error.notAvailable) return <Screen><ComingSoon what="Sprocket" /></Screen>;
    return <Screen><ErrorState message={errorMessage(status.error)} onRetry={() => void status.refetch()} /></Screen>;
  }
  if (!status.data.enabled) {
    return <Screen><Card style={{ alignItems: 'center' }}><T style={{ textAlign: 'center' }}>{status.data.message}</T></Card></Screen>;
  }
  const usage = chat.usage ?? status.data.usage;

  return (
    <Screen scroll={false} edges={['bottom']}>
      <ScrollView
        ref={scroller}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => { if (chat.turns.length) scroller.current?.scrollToEnd({ animated: true }); }}
        // The page shrinks when the keyboard opens: keep the latest answer in sight above the composer.
        onLayout={() => { if (chat.turns.length) scroller.current?.scrollToEnd({ animated: false }); }}
      >
        <T kind="small">Your work assistant. It looks things up for you — it never changes anything.</T>
        <Briefing />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityLabel="Quick questions">
          {QUICK_ACTIONS.map((a) => <FilterChip key={a.label} label={a.label} on={false} onPress={() => { if (!sending) void send(a.prompt); }} />)}
        </View>
        {chat.turns.length === 0 ? (
          <T kind="small">Ask about your tasks, follow-ups, leads, an order number, or what fits a car.</T>
        ) : null}
        {chat.turns.map((t, i) => (t.role === 'user' ? (
          <View key={t.id ?? `u${i}`} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: colors.green, borderRadius: radius.lg, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 8 }}>
            <T style={{ color: colors.onPrimary }}>{t.text}</T>
          </View>
        ) : (
          <View key={t.id ?? `a${i}`} style={{ alignSelf: 'flex-start', maxWidth: '92%', gap: 4 }}>
            <View style={{ backgroundColor: t.failed ? colors.warnSoft : colors.card, borderWidth: 1, borderColor: t.failed ? colors.warnSoft : colors.line, borderRadius: radius.lg, borderBottomLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}>
              {t.text ? <SprocketText text={t.pending ? streamingText(t.text) : t.text} refs={t.pending ? [] : t.refs} color={t.failed ? colors.warn : colors.ink2} /> : null}
              {t.pending ? (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={colors.muted} /><T kind="caption">{t.activity ?? 'Writing'}…</T>
                </View>
              ) : null}
            </View>
            {!t.pending && !t.failed && t.id ? (
              <View style={{ flexDirection: 'row', gap: 14, paddingLeft: 6 }}>
                <Pressable onPress={() => void rate(i, 'up')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Helpful" accessibilityState={{ selected: t.feedback === 'up' }}>
                  <Ionicons name={t.feedback === 'up' ? 'thumbs-up' : 'thumbs-up-outline'} size={16} color={t.feedback === 'up' ? colors.green : colors.muted} />
                </Pressable>
                <Pressable onPress={() => void rate(i, 'down')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Not helpful" accessibilityState={{ selected: t.feedback === 'down' }}>
                  <Ionicons name={t.feedback === 'down' ? 'thumbs-down' : 'thumbs-down-outline'} size={16} color={t.feedback === 'down' ? colors.bad : colors.muted} />
                </Pressable>
              </View>
            ) : null}
          </View>
        )))}
      </ScrollView>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: 4, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' }}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask Sprocket… e.g. status of order 12345"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Ask Sprocket"
            multiline
            maxLength={MAX_MESSAGE_CHARS}
            style={{ flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, fontFamily: font.regular, fontSize: 15, color: colors.ink }}
          />
          <Button label="Send" variant="primary" icon="send" loading={sending} disabled={!input.trim()} onPress={() => void send(input)} />
        </View>
        <T kind="caption" style={{ textAlign: 'right' }}>{usage.remaining} of {usage.cap} messages left today</T>
      </View>
    </Screen>
  );
}

/** Feature switch "Sprocket" (Developer head, staff panel → Feature switches). */
export default function SprocketScreen() {
  return <FeatureScreen feature="sprocket" name="Sprocket"><SprocketScreenContent /></FeatureScreen>;
}
