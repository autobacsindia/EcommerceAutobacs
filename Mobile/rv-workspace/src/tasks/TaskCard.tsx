/**
 * One task as a card, everywhere tasks are listed (Today, Tasks list, Week,
 * Board). Swipe right → Done; swipe left → Tomorrow / Reassign. Each action is
 * offered only when the server's `can` flags allow it, and nothing changes on
 * the card until the server has answered (useTaskActions). Tap opens the task.
 */
import { useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeIn, FadeOut, LinearTransition, ZoomIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { TaskRow } from '../api';
import { formatDay, istDate } from '../lib/dates';
import { colors, font, radius } from '../theme';
import { haptic } from '../ui/haptics';
import { AvatarStack, PressScale } from '../ui/premium';
import { useTaskActions } from './useTaskActions';
import { Pressable, Text } from '../ui/selectable';

const PRIORITY_COLOR: Record<TaskRow['priority'], string> = {
  urgent: colors.bad, high: colors.orange, normal: colors.line, low: colors.line,
};
const STATUS_ICON: Record<TaskRow['status'], { name: keyof typeof Ionicons.glyphMap; color: string }> = {
  todo: { name: 'ellipse-outline', color: colors.muted },
  in_progress: { name: 'play-circle', color: colors.info },
  waiting: { name: 'pause-circle', color: colors.warn },
  done: { name: 'checkmark-circle', color: colors.green },
};

/** "Today 5:30 pm" / "Tomorrow" / "Fri 5 Dec" / "2 days late". */
export function dueWords(t: Pick<TaskRow, 'dueOn' | 'dueTime' | 'overdue'>, today = istDate()): { text: string; tone: 'bad' | 'warn' | 'muted' } | null {
  if (!t.dueOn) return null;
  const days = Math.round((Date.parse(`${t.dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  const time = t.dueTime ? ` ${t.dueTime}` : '';
  if (t.overdue || days < 0) return { text: days < 0 ? `${-days} day${days === -1 ? '' : 's'} late` : `Late${time}`, tone: 'bad' };
  if (days === 0) return { text: `Today${time}`, tone: 'warn' };
  if (days === 1) return { text: `Tomorrow${time}`, tone: 'muted' };
  return { text: `${formatDay(t.dueOn)}${time}`, tone: 'muted' };
}

function Action({ icon, label, color, onPress, side = 'right' }: { icon: keyof typeof Ionicons.glyphMap; label: string; color: string; onPress: () => void; side?: 'left' | 'right' }) {
  return (
    <Pressable onPress={onPress} style={[styles.action, { backgroundColor: color }, side === 'left' ? { marginLeft: 0, marginRight: 6 } : null]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={20} color={colors.white} />
      <Text style={styles.actionText} maxFontSizeMultiplier={1.1}>{label}</Text>
    </Pressable>
  );
}

export function TaskCard({ t, compact = false, swipe = true, picked, onPick }: {
  t: TaskRow; compact?: boolean; swipe?: boolean;
  /** Picking several: a tap picks the card instead of opening it. */
  picked?: boolean; onPick?: () => void;
}) {
  const ref = useRef<SwipeableMethods>(null);
  const { complete, finish, snooze, reschedule } = useTaskActions();
  const busy = (complete.isPending && complete.variables?.id === t.id) || (reschedule.isPending && reschedule.variables?.t.id === t.id);
  const justDone = complete.isSuccess && complete.variables?.id === t.id;
  const canDone = t.can.status && t.status !== 'done' && t.bucket === 'open';
  const canMove = t.can.edit && t.bucket === 'open';
  const due = dueWords(t);
  const open = () => router.push({ pathname: '/tasks/[id]', params: { id: t.id } });

  const card = (
    <PressScale onPress={onPick ?? open} accessibilityLabel={`${t.code} ${t.title}${due ? `, ${due.text}` : ''}`} style={[styles.card, busy && { opacity: 0.55 }, picked && { borderColor: colors.green, backgroundColor: colors.greenSoft }]}>
      <View style={[styles.stripe, { backgroundColor: PRIORITY_COLOR[t.priority] }]} />
      <View style={{ flex: 1, gap: compact ? 4 : 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          {onPick ? <Ionicons name={picked ? 'checkbox' : 'square-outline'} size={20} color={picked ? colors.green : colors.muted} /> : justDone || t.status === 'done' ? (
            <Animated.View entering={ZoomIn.springify().damping(10)}><Ionicons name="checkmark-circle" size={20} color={colors.green} /></Animated.View>
          ) : (
            <Ionicons name={STATUS_ICON[t.status].name} size={20} color={STATUS_ICON[t.status].color} />
          )}
          <Text
            style={[styles.title, (justDone || t.status === 'done') && { textDecorationLine: 'line-through', color: colors.muted }]}
            numberOfLines={compact ? 2 : 3}
          >
            {t.title}
          </Text>
        </View>
        <View style={styles.meta}>
          <Text style={styles.code}>{t.code}</Text>
          {due ? (
            <View style={[styles.due, due.tone === 'bad' && { backgroundColor: colors.badSoft }, due.tone === 'warn' && { backgroundColor: colors.warnSoft }]}>
              <Ionicons name="calendar-clear-outline" size={11} color={due.tone === 'bad' ? colors.bad : due.tone === 'warn' ? colors.warn : colors.muted} />
              <Text style={[styles.dueText, { color: due.tone === 'bad' ? colors.bad : due.tone === 'warn' ? colors.warn : colors.muted }]}>{due.text}</Text>
            </View>
          ) : null}
          {t.priority === 'urgent' || t.priority === 'high' ? (
            <View style={styles.flag}><Ionicons name="flag" size={11} color={PRIORITY_COLOR[t.priority]} /><Text style={[styles.dueText, { color: PRIORITY_COLOR[t.priority] }]}>{t.priorityLabel}</Text></View>
          ) : null}
          {t.needsReason ? <View style={[styles.due, { backgroundColor: colors.badSoft }]}><Text style={[styles.dueText, { color: colors.bad }]}>Say why it is late</Text></View> : null}
          {t.needsAccept ? <View style={[styles.due, { backgroundColor: colors.infoSoft }]}><Text style={[styles.dueText, { color: colors.info }]}>New · accept</Text></View> : null}
          {t.checklist.total ? (
            <View style={styles.flag}><Ionicons name="checkbox-outline" size={12} color={colors.muted} /><Text style={styles.metaText}>{t.checklist.done}/{t.checklist.total}</Text></View>
          ) : null}
          {t.subtasks?.total ? (
            <View style={styles.flag}><Ionicons name="git-branch-outline" size={12} color={colors.muted} /><Text style={styles.metaText}>{t.subtasks.done}/{t.subtasks.total}</Text></View>
          ) : null}
          {t.waitingOn ? <View style={styles.flag}><Ionicons name="hourglass-outline" size={11} color={colors.warn} /><Text style={styles.metaText}>Waiting on {t.waitingOn}</Text></View> : null}
          {t.tags?.slice(0, 2).map((tag) => <Text key={tag} style={styles.metaText}>#{tag}</Text>)}
          {t.commentCount ? (
            <View style={styles.flag}><Ionicons name="chatbubble-outline" size={11} color={colors.muted} /><Text style={styles.metaText}>{t.commentCount}</Text></View>
          ) : null}
          <View style={{ flex: 1 }} />
          {!compact && t.assignees.length ? <AvatarStack names={t.assignees.map((a) => a.name)} /> : null}
        </View>
      </View>
    </PressScale>
  );

  // Web previews: no swipe (mouse drag fights scrolling); tap still opens the task.
  if (!swipe || onPick || Platform.OS === 'web' || (!canDone && !canMove)) {
    return <Animated.View entering={FadeIn} exiting={FadeOut} layout={LinearTransition}>{card}</Animated.View>;
  }
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut} layout={LinearTransition}>
      <ReanimatedSwipeable
        ref={ref}
        friction={1.6}
        leftThreshold={70}
        rightThreshold={60}
        overshootLeft={false}
        overshootRight={false}
        containerStyle={{ borderRadius: radius.lg }}
        renderLeftActions={canDone ? () => (
          <Action side="left" icon="checkmark-done" label="Done" color={colors.green} onPress={() => { ref.current?.close(); finish(t); }} />
        ) : undefined}
        renderRightActions={canMove ? () => (
          <View style={{ flexDirection: 'row' }}>
            <Action icon="sunny-outline" label="Tomorrow" color={colors.warn} onPress={() => { ref.current?.close(); snooze(t); }} />
            <Action icon="person-add-outline" label="Reassign" color={colors.info} onPress={() => { ref.current?.close(); router.push({ pathname: '/tasks/[id]', params: { id: t.id, edit: 'people' } }); }} />
          </View>
        ) : undefined}
        onSwipeableWillOpen={() => haptic.light()}
        onSwipeableOpen={(dir) => {
          // A full swipe right is the gesture itself: no second tap needed.
          if (dir === 'right' && canDone) { ref.current?.close(); finish(t); }
        }}
      >
        {card}
      </ReanimatedSwipeable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', gap: 10, backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line,
    paddingVertical: 12, paddingRight: 12, paddingLeft: 0, overflow: 'hidden',
  },
  stripe: { width: 4, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  title: { flex: 1, fontFamily: font.bold, fontSize: 15, lineHeight: 20, color: colors.ink },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingLeft: 28 },
  code: { fontFamily: font.medium, fontSize: 11.5, color: colors.muted },
  due: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.bg, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 2 },
  dueText: { fontFamily: font.bold, fontSize: 11 },
  flag: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  metaText: { fontFamily: font.medium, fontSize: 11.5, color: colors.muted },
  action: { width: 84, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: radius.lg, marginLeft: 6 },
  actionText: { fontFamily: font.bold, fontSize: 12, color: colors.white },
});
