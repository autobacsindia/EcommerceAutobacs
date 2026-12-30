/**
 * Polls, WhatsApp-style: the card inside a message bubble (tap an answer to
 * vote, tap it again to take it back, "View votes" lists who chose what) and
 * the "Create poll" sheet opened from the attach menu.
 *
 * The tally comes from the server; a tap is drawn at once (hooks.useVote) with
 * the same rule (lib/poll.ts) and replaced by the server's answer.
 */
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Switch, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import type { Message, Poll } from '../api/types';
import { errorMessage } from '../api/http';
import { newClientId } from '../lib/ids';
import {
  POLL_MAX_OPTIONS, POLL_MIN_OPTIONS, pollCardWidth, POLL_OPTION_MAX, POLL_QUESTION_MAX, addOption, barShare, checkPollDraft, myVotes, nextVotes, removeOption, typeOption,
  type OptionBoxes,
} from '../lib/poll';
import { colors, font, radius, spacing } from '../theme';
import { Avatar } from '../ui/chat';
import { NO_PEOPLE, usePeople, useVote } from './hooks';
import { tapHaptic } from './haptics';
import { Pressable, Text } from '../ui/selectable';

export function PollCard({ m, poll, meId, bubbleMax }: { m: Message; poll: Poll; meId: string; bubbleMax?: number }) {
  const vote = useVote(meId);
  const width = pollCardWidth(useWindowDimensions().width, bubbleMax);
  const [showVotes, setShowVotes] = useState(false);
  const mine = new Set(myVotes(poll, meId));
  const canVote = !m.pending && !m.deleted;
  return (
    <View style={[styles.card, { width }]}>
      <View style={styles.qRow}>
        <Ionicons name="bar-chart" size={15} color={colors.muted} />
        <Text style={styles.question}>{poll.question}</Text>
      </View>
      <Text style={styles.hint}>{poll.multiple ? 'Select one or more' : 'Select one'}</Text>
      {poll.options.map((o) => {
        const chosen = mine.has(o.id);
        return (
          <Pressable
            key={o.id}
            disabled={!canVote}
            onPress={() => {
              tapHaptic();
              vote(m, nextVotes(poll, meId, o.id));
            }}
            style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
            accessibilityRole={poll.multiple ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: chosen, disabled: !canVote }}
            accessibilityLabel={`${o.text}, ${o.count} ${o.count === 1 ? 'vote' : 'votes'}`}
          >
            <View style={styles.optionRow}>
              <View style={[styles.tick, poll.multiple ? styles.square : styles.round, chosen && styles.tickOn]}>
                {chosen ? <Ionicons name="checkmark" size={13} color={colors.white} /> : null}
              </View>
              <Text style={styles.optionText}>{o.text}</Text>
              <Text style={styles.count}>{o.count}</Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.bar, { width: `${barShare(poll, o.id) * 100}%` }, chosen && { backgroundColor: colors.green }]} />
            </View>
          </Pressable>
        );
      })}
      <Pressable onPress={() => setShowVotes(true)} style={styles.viewVotes} accessibilityRole="button">
        <Text style={styles.viewVotesText}>View votes</Text>
        <Text style={styles.hint}> · {poll.voterCount} {poll.voterCount === 1 ? 'person' : 'people'} voted</Text>
      </Pressable>
      {showVotes ? <VotesSheet poll={poll} meId={meId} onClose={() => setShowVotes(false)} /> : null}
    </View>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { bottom, top } = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {/* The sheet rides up on top of the keyboard while a question or option is typed, and
          shrinks (its list scrolls) so its top stays below the status bar. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Pressable style={[styles.backdrop, { minHeight: top + spacing.lg }]} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: bottom + spacing.lg }]}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={24} color={colors.ink2} />
          </Pressable>
        </View>
        {children}
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function VotesSheet({ poll, meId, onClose }: { poll: Poll; meId: string; onClose: () => void }) {
  const people = usePeople().data ?? NO_PEOPLE;
  const nameOf = (id: string) => (id === meId ? 'You' : people.find((p) => p.id === id)?.name ?? 'Former member');
  return (
    <Sheet title="Poll details" onClose={onClose}>
      <ScrollView style={{ maxHeight: 480 }}>
        <Text style={[styles.question, { marginBottom: spacing.md }]}>{poll.question}</Text>
        {poll.options.map((o) => (
          <View key={o.id} style={{ marginBottom: spacing.md }}>
            <View style={styles.optionRow}>
              <Text style={[styles.optionText, { fontFamily: font.bold }]}>{o.text}</Text>
              <Text style={styles.count}>{o.count} {o.count === 1 ? 'vote' : 'votes'}</Text>
            </View>
            {o.userIds.length ? (
              o.userIds.map((id) => (
                <View key={id} style={styles.voter}>
                  <Avatar name={nameOf(id)} url={people.find((p) => p.id === id)?.avatarUrl} size={28} />
                  <Text style={styles.voterName}>{nameOf(id)}</Text>
                </View>
              ))
            ) : (
              <Text style={styles.hint}>No votes</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

/** "Create poll": a question, 2–12 options, and whether people may pick several. */
export function PollSheet({
  onCreate,
  onClose,
}: {
  onCreate: (input: { question: string; options: string[]; multiple: boolean; clientId: string }) => Promise<unknown>;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [{ options, focusAt }, setBoxes] = useState<OptionBoxes>({ options: ['', ''], focusAt: -1 });
  const [multiple, setMultiple] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One id for this poll, kept across "Send" retries, so the server makes them one poll.
  const [clientId] = useState(newClientId);
  const draft = checkPollDraft(question, options);
  const filled = options.filter((o) => o.trim()).length;

  const send = async () => {
    if (draft.error || busy) return;
    setBusy(true);
    setError('');
    try {
      await onCreate({ question: draft.question, options: draft.options, multiple, clientId });
      onClose();
    } catch (e) {
      setError(errorMessage(e) || 'Could not send the poll. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Create poll" onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 520 }}>
        <Text style={styles.label}>Question</Text>
        <TextInput
          value={question}
          onChangeText={setQuestion}
          placeholder="Ask a question"
          placeholderTextColor={colors.muted}
          maxLength={POLL_QUESTION_MAX}
          autoFocus
          style={styles.input}
          accessibilityLabel="Question"
        />
        <Text style={[styles.label, { marginTop: spacing.md }]}>Options</Text>
        {options.map((o, i) => (
          <View key={i} style={styles.optionInputRow}>
            <TextInput
              value={o}
              onChangeText={(v) => setBoxes((b) => typeOption(b, i, v))}
              placeholder={`Option ${i + 1}`}
              placeholderTextColor={colors.muted}
              maxLength={POLL_OPTION_MAX}
              style={[styles.input, { flex: 1 }]}
              accessibilityLabel={`Option ${i + 1}`}
              autoFocus={i === focusAt}
            />
            {options.length > POLL_MIN_OPTIONS ? (
              <Pressable
                onPress={() => setBoxes((b) => removeOption(b, i))}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Remove option ${i + 1}`}
              >
                <Ionicons name="close-circle" size={22} color={colors.muted} />
              </Pressable>
            ) : null}
          </View>
        ))}
        {/* Always visible: a poll often has more than two answers (A / B / C…). */}
        <View style={styles.addRow}>
          {options.length < POLL_MAX_OPTIONS ? (
            <Pressable onPress={() => setBoxes(addOption)} hitSlop={6} accessibilityRole="button" style={styles.addBtn}>
              <Ionicons name="add" size={18} color={colors.green} />
              <Text style={styles.addText}>Add option</Text>
            </Pressable>
          ) : <View />}
          <Text style={styles.hint}>{options.length}/{POLL_MAX_OPTIONS} options</Text>
        </View>
        <View style={styles.switchRow}>
          <Text style={styles.optionText}>Allow multiple answers</Text>
          <Switch value={multiple} onValueChange={setMultiple} trackColor={{ true: colors.green }} accessibilityLabel="Allow multiple answers" />
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : draft.error && filled >= POLL_MIN_OPTIONS && question.trim() ? <Text style={styles.error}>{draft.error}</Text> : null}
        <Pressable
          onPress={() => void send()}
          disabled={!!draft.error || busy}
          style={[styles.send, (!!draft.error || busy) && { opacity: 0.5 }]}
          accessibilityRole="button"
          accessibilityLabel="Send poll"
        >
          <Text style={styles.sendText}>{busy ? 'Sending…' : 'Send poll'}</Text>
        </Pressable>
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 2 },
  qRow: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  question: { flexGrow: 1, flexShrink: 1, fontFamily: font.bold, fontSize: 15.5, lineHeight: 21, color: colors.ink },
  hint: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  option: { paddingVertical: 6 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionText: { flexGrow: 1, flexShrink: 1, fontFamily: font.regular, fontSize: 15, color: colors.ink },
  count: { fontFamily: font.bold, fontSize: 13, color: colors.muted },
  tick: { width: 20, height: 20, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  round: { borderRadius: 10 },
  square: { borderRadius: 5 },
  tickOn: { backgroundColor: colors.green, borderColor: colors.green },
  track: { height: 5, borderRadius: 3, backgroundColor: colors.track, marginTop: 5, marginLeft: 28, overflow: 'hidden' },
  bar: { height: 5, borderRadius: 3, backgroundColor: colors.muted },
  viewVotes: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: 6, paddingTop: 8, paddingBottom: 2 },
  viewVotesText: { fontFamily: font.bold, fontSize: 14, color: colors.greenText },
  backdrop: { flex: 1, backgroundColor: colors.backdrop },
  sheet: { flexShrink: 1, backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  sheetTitle: { fontFamily: font.heading, fontSize: 18, color: colors.ink },
  label: { fontFamily: font.bold, fontSize: 13, color: colors.ink2, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 9, fontFamily: font.regular, fontSize: 15, color: colors.ink },
  optionInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md },
  error: { fontFamily: font.regular, fontSize: 13, color: colors.bad, marginTop: spacing.sm },
  send: { backgroundColor: colors.green, borderRadius: radius.pill, paddingVertical: 12, alignItems: 'center', marginTop: spacing.lg },
  sendText: { fontFamily: font.bold, fontSize: 15, color: colors.white },
  addRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4 },
  addText: { fontFamily: font.bold, fontSize: 14, color: colors.greenText },
  voter: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  voterName: { fontFamily: font.regular, fontSize: 14, color: colors.ink },
});
