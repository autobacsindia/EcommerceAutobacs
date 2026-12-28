/**
 * Rexa's chat — the website's panel (Front-end/web/src/components/rexa/
 * RexaChat.tsx) as a full-screen sheet: the same dark header with her face and
 * status line, the welcome with her full body (Santa Rexa waves in December),
 * "Pick your ride" chips and starters, the same bubbles, product cards, links
 * and composer. Colours are the website's (#0f1111 ink, #d8232a red).
 *
 * Money: a price is shown only on a product card, and cards come from the
 * server's catalogue read. Her text is never read for prices.
 *
 * The chat lives in memory for the app session (like the website's tab), at
 * most 30 turns; the last 8 go back with each question.
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { SizedImage } from '../media/SizedImage';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  FadeIn, FadeInDown, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { font, fs, inr } from '../theme';
import { WHATSAPP_URL } from '../support';
import { askRexa, getRexaStatus } from './api';
import { RexaBody, RexaFace, Snow } from './RexaFace';
import {
  MAX_CHARS, MAX_KEPT_TURNS, REXA, historyFrom, moodAfterReply, moodForDraft, orderRoute, percentOff, phaseText,
  productRoute, searchRoute, wordsFor, type RexaCard, type RexaLook, type RexaMood, type RexaStatus, type Turn,
} from './rules';
import { Pressable, Text } from '../ui/selectable';

const INK = '#0f1111';
const RED = '#d8232a';
const GREY = '#737373';

/** Chat kept for the app session (the website keeps it for the browser tab). */
let kept: Turn[] = [];

const TEAM_TEXT = encodeURIComponent('Hi Autobacs India! I was chatting with Rexa in the app and need help.');
const TEAM_URL = `${WHATSAPP_URL}?text=${TEAM_TEXT}`;

export function RexaSheet({
  visible, onClose, look, status: initialStatus,
}: { visible: boolean; onClose: () => void; look: RexaLook; status: RexaStatus | null }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const words = wordsFor(look);
  const [turns, setTurnsState] = useState<Turn[]>(kept);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [mood, setMood] = useState<RexaMood>(kept.length ? 'idle' : 'greeting');
  const [phase, setPhase] = useState<'online' | 'thinking' | 'looking'>('online');
  const [status, setStatus] = useState<RexaStatus | null>(initialStatus);
  const nextId = useRef(kept.length ? Math.max(...kept.map((t) => t.id)) + 1 : 1);
  const abortRef = useRef<AbortController | null>(null);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logRef = useRef<ScrollViewInstance>(null);
  const { height: kb } = useReanimatedKeyboardAnimation();

  const setTurns = useCallback((fn: (all: Turn[]) => Turn[]) => {
    setTurnsState((all) => {
      const next = fn(all);
      kept = next.filter((t) => !t.pending).slice(-MAX_KEPT_TURNS);
      return next;
    });
  }, []);

  // Who is asking — refreshed on open, so signing in shows "Yo Anu".
  useEffect(() => {
    if (!visible) return undefined;
    const ctrl = new AbortController();
    getRexaStatus(ctrl.signal).then((s) => { if (!ctrl.signal.aborted) setStatus(s); }).catch(() => {});
    return () => ctrl.abort();
  }, [visible]);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (moodTimer.current) clearTimeout(moodTimer.current);
    if (lookTimer.current) clearTimeout(lookTimer.current);
  }, []);

  const settleMood = useCallback((m: RexaMood) => {
    setMood(m);
    if (moodTimer.current) clearTimeout(moodTimer.current);
    moodTimer.current = setTimeout(() => setMood('idle'), 7000);
  }, []);

  const ask = useCallback(async (question: string) => {
    const q = question.trim().slice(0, MAX_CHARS);
    if (!q || busy) return;
    const history = historyFrom(turns);
    const youId = nextId.current++;
    const botId = nextId.current++;
    setTurns((all) => [...all, { id: youId, from: 'you', text: q }, { id: botId, from: 'rexa', text: '', pending: true, mood: 'thinking' }]);
    setDraft('');
    setBusy(true);
    setMood('thinking');
    setPhase('thinking');
    // The website switches to "Raiding the warehouse…" when she starts a lookup;
    // the app gets the answer in one piece, so show it after a moment instead.
    lookTimer.current = setTimeout(() => { setPhase('looking'); setMood('looking'); }, 2500);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const r = await askRexa({ message: q, history }, ctrl.signal);
      const finalMood: RexaMood = r.error ? 'oh' : moodAfterReply({ sorry: r.sorry, cards: r.cards.length, id: botId });
      setTurns((all) => all.map((t) => (t.id === botId
        ? { ...t, pending: false, text: r.text, cards: r.cards, more: r.more, orders: r.orders, team: r.team, signIn: r.signIn, error: r.error, mood: finalMood }
        : t)));
      settleMood(finalMood);
    } catch {
      // Aborted (new chat / closed): drop the unanswered bubble.
      setTurns((all) => all.filter((t) => t.id !== botId));
    } finally {
      if (lookTimer.current) clearTimeout(lookTimer.current);
      setBusy(false);
      setPhase('online');
      abortRef.current = null;
    }
  }, [busy, turns, setTurns, settleMood]);

  useEffect(() => {
    if (turns.length) setTimeout(() => logRef.current?.scrollToEnd({ animated: true }), 60);
  }, [turns]);

  const onDraft = (value: string) => {
    setDraft(value);
    if (busy) return;
    if (moodTimer.current) clearTimeout(moodTimer.current);
    setMood(moodForDraft(value) ?? (turns.length ? 'idle' : 'greeting'));
  };

  const restart = () => {
    abortRef.current?.abort();
    setTurns(() => []);
    setMood('greeting');
  };

  const go = (route: string) => {
    onClose();
    router.push(route as never);
  };
  const team = () => { Linking.openURL(TEAM_URL).catch(() => {}); };

  const signedIn = status?.signedIn === true;
  const typing = !busy && draft.trim().length > 0;

  // The composer rides up with the keyboard (Modal = own window; same as src/ui/Sheet).
  const lift = useAnimatedStyle(() => ({ paddingBottom: -kb.value }));

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[s.screen, lift]}>
        {/* Header */}
        <LinearGradient
          colors={[INK, '#1b1c20', '#2a0d0f']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[s.header, { paddingTop: insets.top + 14 }]}
        >
          <View pointerEvents="none" style={[s.headerGlow, { width: 220, height: 220, borderRadius: 110, right: -70, top: -96, opacity: 0.18 }]} />
          <View pointerEvents="none" style={[s.headerGlow, { width: 150, height: 150, borderRadius: 75, right: -36, top: -62, opacity: 0.35 }]} />
          <View pointerEvents="none" style={s.headerGlow} />
          <View style={s.headerFace}>
            <RexaFace mood={mood} size={48} look={look} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={s.nameRow}>
              <Text style={s.name}>Rexa</Text>
              <Ionicons name="sparkles" size={14} color="#ff7a59" />
              <View style={s.aiBadge}><Text style={s.aiText}>AI</Text></View>
            </View>
            <View style={s.statusRow} accessibilityLiveRegion="polite">
              <View style={[s.statusDot, { backgroundColor: phase === 'online' ? '#34d399' : '#fbbf24' }]} />
              <Text style={s.statusText} numberOfLines={1}>{phaseText(phase, typing, words.tagline)}</Text>
            </View>
          </View>
          {turns.length > 0 && (
            <HeaderButton icon="refresh" label="Start a new chat" onPress={restart} />
          )}
          <HeaderButton icon="close" label="Close Rexa chat" onPress={onClose} size={22} />
        </LinearGradient>

        {/* Conversation */}
        <ScrollView
          ref={logRef}
          style={s.log}
          contentContainerStyle={s.logContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View pointerEvents="none" style={s.bgRed} />
          {turns.length === 0 ? (
            <Welcome look={look} words={words} firstName={status?.firstName ?? null} signedIn={signedIn} onAsk={ask} />
          ) : (
            turns.map((t) => (
              <TurnView
                key={t.id}
                turn={t}
                look={look}
                liveMood={mood}
                signedIn={signedIn}
                onGo={go}
                onTeam={team}
              />
            ))
          )}
        </ScrollView>

        {/* Composer */}
        <View style={[s.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <View style={s.inputRow}>
            <TextInput
              value={draft}
              onChangeText={onDraft}
              placeholder={words.placeholder}
              placeholderTextColor="#a3a3a3"
              maxLength={MAX_CHARS}
              multiline
              style={s.input}
              accessibilityLabel="Ask Rexa a question"
              returnKeyType="send"
              blurOnSubmit
              onSubmitEditing={() => ask(draft)}
            />
            <Pressable
              onPress={() => ask(draft)}
              disabled={busy || !draft.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send"
              style={({ pressed }) => [pressed && { transform: [{ scale: 0.94 }] }]}
            >
              <LinearGradient
                colors={busy || !draft.trim() ? ['#e5e5e5', '#d4d4d4'] : [RED, '#a5141a']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={s.send}
              >
                <Ionicons name="arrow-up" size={18} color="#fff" />
              </LinearGradient>
            </Pressable>
          </View>
          <View style={s.footRow}>
            <Text style={s.footNote} numberOfLines={2}>Rexa is an AI and can make mistakes. Prices on cards are live.</Text>
            <Pressable onPress={team} hitSlop={8} accessibilityRole="link">
              <Text style={s.footTeam}>Talk to our team</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

function HeaderButton({ icon, label, onPress, size = 18 }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; size?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={({ pressed }) => [s.headBtn, pressed && { backgroundColor: 'rgba(255,255,255,0.1)' }]}>
      <Ionicons name={icon} size={size} color="rgba(255,255,255,0.8)" />
    </Pressable>
  );
}

function Welcome({
  look, words, firstName, signedIn, onAsk,
}: { look: RexaLook; words: ReturnType<typeof wordsFor>; firstName: string | null; signedIn: boolean; onAsk: (q: string) => void }) {
  const { height } = useWindowDimensions();
  const tall = height >= 860;
  const bodyH = look === 'christmas' ? (tall ? 230 : 190) : (tall ? 190 : 150);
  const bodyW = look === 'christmas' ? (tall ? 110 : 92) : (tall ? 111 : 88);
  return (
    <Animated.View entering={FadeIn.duration(300)} style={s.welcome}>
      <View style={s.bodyWrap}>
        <View pointerEvents="none" style={[s.bodyGlow, { width: 210, height: 210, borderRadius: 105, top: -20, opacity: 0.5 }]} />
        <View pointerEvents="none" style={[s.bodyGlow, { width: 150, height: 150, borderRadius: 75, top: 10 }]} />
        {look === 'christmas' && <Snow width={bodyW + 64} height={bodyH} />}
        <RexaBody look={look} width={bodyW} height={bodyH} />
      </View>
      <Text style={s.greet}>{words.greeting(firstName)}</Text>
      <Text style={s.intro}>{words.intro(signedIn)}</Text>
      <Text style={s.pick}>PICK YOUR RIDE</Text>
      <View style={s.rides}>
        {REXA.rides.map((r) => (
          <Pressable key={r.label} onPress={() => onAsk(r.ask)} accessibilityRole="button" style={({ pressed }) => [s.ride, pressed && { backgroundColor: RED }]}>
            <Text style={s.rideText}>{r.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.starters}>
        {words.starters.map((q) => (
          <Pressable key={q} onPress={() => onAsk(q)} accessibilityRole="button" style={({ pressed }) => [s.starter, pressed && { borderColor: 'rgba(216,35,42,0.4)' }]}>
            <Text style={s.starterText}>{q}</Text>
            <Ionicons name="arrow-up" size={16} color="#a3a3a3" style={{ transform: [{ rotate: '45deg' }] }} />
          </Pressable>
        ))}
      </View>
    </Animated.View>
  );
}

const TurnView = memo(function TurnView({
  turn: t, look, liveMood, signedIn, onGo, onTeam,
}: { turn: Turn; look: RexaLook; liveMood: RexaMood; signedIn: boolean; onGo: (route: string) => void; onTeam: () => void }) {
  if (t.from === 'you') {
    return (
      <Animated.View entering={FadeInDown.duration(220)} style={s.youRow}>
        <View style={s.youBubble}><Text style={s.youText}>{t.text}</Text></View>
      </Animated.View>
    );
  }
  const orders = (t.orders ?? []).map((o) => ({ ...o, route: orderRoute(o.href) })).filter((o) => o.route);
  return (
    <Animated.View entering={FadeInDown.duration(220)} style={s.rexaTurn}>
      <View style={s.rexaRow}>
        <View style={s.smallFace}><RexaFace mood={t.pending ? liveMood : (t.mood || 'idle')} size={32} look={look} /></View>
        <View style={[s.rexaBubble, t.error && s.errorBubble]}>
          {t.text ? <RexaText text={t.text} error={!!t.error} /> : <TypingDots />}
        </View>
      </View>
      {t.cards?.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.cards}>
          {t.cards.map((c) => <CardView key={c.id} card={c} onGo={onGo} />)}
          {t.more && (
            <Pressable onPress={() => onGo(searchRoute(t.more!))} accessibilityRole="button">
              <LinearGradient colors={[INK, '#2a0d0f']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.moreTile}>
                <View style={s.moreIcon}><Ionicons name="arrow-forward" size={20} color="#fff" /></View>
                <Text style={s.moreTitle}>See all results</Text>
                <Text style={s.moreSub}>in the store</Text>
              </LinearGradient>
            </Pressable>
          )}
        </ScrollView>
      ) : null}
      {t.cards?.length && t.more ? (
        <View style={s.moreRow}>
          <Text style={s.moreHint}>{t.cards.length > 1 ? `${t.cards.length} picks here · swipe for more →` : 'Top pick here'}</Text>
          <Pressable onPress={() => onGo(searchRoute(t.more!))} style={s.showAll} accessibilityRole="button">
            <Text style={s.showAllText}>Show all results</Text>
            <Ionicons name="arrow-forward" size={13} color="#fff" />
          </Pressable>
        </View>
      ) : null}
      {(orders.length || t.team || (t.signIn && !signedIn)) ? (
        <View style={s.actions}>
          {orders.map((o) => (
            <Pressable key={o.href} onPress={() => onGo(o.route!)} style={s.orderChip} accessibilityRole="button">
              <Ionicons name="cube-outline" size={14} color={INK} />
              <Text style={s.orderText}>View order {o.ref}</Text>
            </Pressable>
          ))}
          {t.signIn && !signedIn && (
            <Pressable onPress={() => onGo('/login')} style={s.signIn} accessibilityRole="button">
              <Ionicons name="log-in-outline" size={14} color="#fff" />
              <Text style={s.chipWhite}>Sign in</Text>
            </Pressable>
          )}
          {t.team && (
            <Pressable onPress={onTeam} style={s.teamChip} accessibilityRole="button">
              <Ionicons name="chatbubble-ellipses-outline" size={14} color="#fff" />
              <Text style={s.chipWhite}>Talk to our team</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </Animated.View>
  );
});

const STOCK: Record<string, { text: string; bg: string; fg: string; ring: string }> = {
  in: { text: 'In stock', bg: '#ecfdf5', fg: '#047857', ring: '#a7f3d0' },
  low: { text: 'Few left', bg: '#fffbeb', fg: '#b45309', ring: '#fde68a' },
  backorder: { text: 'Backorder', bg: '#f0f9ff', fg: '#0369a1', ring: '#bae6fd' },
  out: { text: 'Out of stock', bg: '#f5f5f5', fg: GREY, ring: '#e5e5e5' },
};

function CardView({ card, onGo }: { card: RexaCard; onGo: (route: string) => void }) {
  const route = productRoute(card.href);
  const off = percentOff(card);
  const stock = card.stock ? STOCK[card.stock] : null;
  return (
    <Pressable
      onPress={() => route && onGo(route)}
      disabled={!route}
      accessibilityRole="button"
      accessibilityLabel={`${card.name}, ${inr(card.price)}`}
      style={({ pressed }) => [s.card, pressed && { transform: [{ scale: 0.97 }] }]}
    >
      <LinearGradient colors={['#fafafa', '#f5f5f5']} style={s.cardImgBox}>
        {card.image ? (
          <SizedImage uri={card.image} size={180} contentFit="contain" style={s.cardImg} cachePolicy="memory-disk" />
        ) : (
          <Ionicons name="cube-outline" size={32} color="#d4d4d4" />
        )}
        {off ? <View style={s.offPill}><Text style={s.offText}>{off}% off</Text></View> : null}
      </LinearGradient>
      <View style={s.cardBody}>
        {!!card.brand && <Text style={s.brand} numberOfLines={1}>{card.brand.toUpperCase()}</Text>}
        <Text style={s.cardName} numberOfLines={2}>{card.name}</Text>
        <View style={s.priceRow}>
          <Text style={s.price}>{inr(card.price)}</Text>
          {card.mrp && card.mrp > card.price ? <Text style={s.mrp}>{inr(card.mrp)}</Text> : null}
        </View>
        {stock && (
          <View style={[s.stock, { backgroundColor: stock.bg, borderColor: stock.ring }]}>
            <Text style={[s.stockText, { color: stock.fg }]}>{stock.text}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

/** Line breaks, "•" bullets and **bold** — nothing else (same as the website's RexaText). */
function RexaText({ text, error }: { text: string; error: boolean }) {
  const lines = text.replace(/\n{3,}/g, '\n\n').split('\n');
  const color = error ? '#78350f' : '#404040';
  return (
    <View>
      {lines.map((line, i) => {
        const bullet = /^\s*(?:[•*-])\s+/.exec(line);
        if (bullet) {
          return (
            <View key={i} style={{ flexDirection: 'row', gap: 8, paddingLeft: 2 }}>
              <Text style={[s.rexaText, { color: RED }]}>•</Text>
              <Text style={[s.rexaText, { color, flex: 1 }]}>{inline(line.slice(bullet[0].length))}</Text>
            </View>
          );
        }
        return line.trim() ? <Text key={i} style={[s.rexaText, { color }]}>{inline(line)}</Text> : <View key={i} style={{ height: 8 }} />;
      })}
    </View>
  );
}

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4
      ? <Text key={i} style={{ fontFamily: font.bold, color: INK }}>{part.slice(2, -2)}</Text>
      : part.replace(/\*\*/g, ''),
  );
}

function TypingDots() {
  return (
    <View style={s.dots} accessibilityLabel="Rexa is typing">
      {[0, 1, 2].map((i) => <Dot key={i} delay={i * 140} />)}
    </View>
  );
}

function Dot({ delay }: { delay: number }) {
  const reduce = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    y.value = withDelay(delay, withRepeat(withSequence(withTiming(-4, { duration: 300 }), withTiming(0, { duration: 300 })), -1, false));
  }, [delay, reduce, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={[s.dot, style]} />;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fbfbfb' },

  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 14, overflow: 'hidden' },
  headerGlow: { position: 'absolute', right: -10, top: -36, width: 90, height: 90, borderRadius: 45, backgroundColor: 'rgba(216,35,42,0.22)' },
  headerFace: {
    width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)', overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { color: '#fff', fontFamily: font.bold, fontSize: fs(15) },
  aiBadge: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2 },
  aiText: { color: 'rgba(255,255,255,0.7)', fontFamily: font.bold, fontSize: fs(9), letterSpacing: 1.5 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { color: 'rgba(255,255,255,0.7)', fontFamily: font.regular, fontSize: fs(12), flexShrink: 1 },
  headBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },

  log: { flex: 1 },
  logContent: { paddingHorizontal: 16, paddingVertical: 16, gap: 16, flexGrow: 1 },
  bgRed: { position: 'absolute', right: -120, top: -120, width: 300, height: 300, borderRadius: 150, backgroundColor: 'rgba(216,35,42,0.02)' },

  welcome: { alignItems: 'center', paddingTop: 4 },
  bodyWrap: { alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 32 },
  bodyGlow: { position: 'absolute', backgroundColor: 'rgba(216,35,42,0.09)' },
  greet: { marginTop: 16, fontFamily: font.heading, fontSize: fs(20), color: INK, textAlign: 'center', letterSpacing: -0.3 },
  intro: { marginTop: 4, maxWidth: 304, fontFamily: font.regular, fontSize: fs(14), lineHeight: fs(21), color: '#525252', textAlign: 'center' },
  pick: { marginTop: 16, fontFamily: font.bold, fontSize: fs(10.5), letterSpacing: 1.9, color: '#a3a3a3' },
  rides: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  ride: { backgroundColor: INK, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  rideText: { color: '#fff', fontFamily: font.bold, fontSize: fs(12) },
  starters: { marginTop: 12, alignSelf: 'stretch', gap: 8 },
  starter: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 16, paddingHorizontal: 16, paddingVertical: 11, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  starterText: { fontFamily: font.medium, fontSize: fs(14), color: INK, flexShrink: 1 },

  youRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  youBubble: {
    maxWidth: '85%', backgroundColor: INK, borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: 16, paddingVertical: 10,
    shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  youText: { color: '#fff', fontFamily: font.regular, fontSize: fs(14), lineHeight: fs(20) },
  rexaTurn: { gap: 8 },
  rexaRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  smallFace: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: '#fff', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', elevation: 2 },
  rexaBubble: {
    maxWidth: '85%', flexShrink: 1, backgroundColor: 'rgba(255,255,255,0.97)', borderRadius: 20, borderBottomLeftRadius: 6,
    paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  errorBubble: { backgroundColor: '#fffbeb', borderColor: '#fde68a' },
  rexaText: { fontFamily: font.regular, fontSize: fs(14), lineHeight: fs(21) },
  dots: { flexDirection: 'row', gap: 4, paddingVertical: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(216,35,42,0.7)' },

  cards: { gap: 12, paddingLeft: 42, paddingRight: 16, paddingBottom: 8 },
  card: {
    width: 160, backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 3,
  },
  cardImgBox: { width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  cardImg: { position: 'absolute', top: 8, left: 8, right: 8, bottom: 8 },
  offPill: { position: 'absolute', left: 8, top: 8, backgroundColor: RED, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  offText: { color: '#fff', fontFamily: font.bold, fontSize: fs(10) },
  cardBody: { padding: 10, gap: 4, flex: 1 },
  brand: { fontFamily: font.bold, fontSize: fs(10), letterSpacing: 1, color: '#a3a3a3' },
  cardName: { fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(17), color: INK },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, paddingTop: 2 },
  price: { fontFamily: font.bold, fontSize: fs(15), color: INK },
  mrp: { fontFamily: font.regular, fontSize: fs(11), color: '#a3a3a3', textDecorationLine: 'line-through' },
  stock: { alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  stockText: { fontFamily: font.bold, fontSize: fs(10) },
  moreTile: { width: 160, flex: 1, minHeight: 240, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16 },
  moreIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: RED, alignItems: 'center', justifyContent: 'center' },
  moreTitle: { color: '#fff', fontFamily: font.bold, fontSize: fs(14) },
  moreSub: { color: 'rgba(255,255,255,0.7)', fontFamily: font.regular, fontSize: fs(11) },
  moreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingLeft: 42, paddingRight: 4 },
  moreHint: { fontFamily: font.regular, fontSize: fs(11), color: GREY, flexShrink: 1 },
  showAll: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: RED, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6,
    shadowColor: RED, shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  showAllText: { color: '#fff', fontFamily: font.bold, fontSize: fs(12) },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 42 },
  orderChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7,
    borderWidth: 1, borderColor: 'rgba(0,0,0,0.1)',
  },
  orderText: { fontFamily: font.bold, fontSize: fs(12), color: INK },
  signIn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: INK, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  teamChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#25D366', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipWhite: { color: '#fff', fontFamily: font.bold, fontSize: fs(12) },

  composer: { borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.05)', backgroundColor: 'rgba(255,255,255,0.95)', paddingHorizontal: 12, paddingTop: 10 },
  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8, backgroundColor: '#fff', borderRadius: 22, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: 'rgba(0,0,0,0.1)',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  input: { flex: 1, maxHeight: 112, minHeight: 36, paddingVertical: 8, fontFamily: font.regular, fontSize: fs(16), color: INK },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  footRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 4, marginTop: 6 },
  footNote: { flex: 1, fontFamily: font.regular, fontSize: fs(10.5), color: '#a3a3a3' },
  footTeam: { fontFamily: font.bold, fontSize: fs(10.5), color: '#128c4a' },
});
