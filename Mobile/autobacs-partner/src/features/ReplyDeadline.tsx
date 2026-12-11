/** The reply-by chip on an enquiry: counts down each minute, amber when close, red when late. */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { deadlineLabel, type DeadlineInput, type DeadlineTone } from '../lib/replyDeadline';
import { colors } from '../theme';
import { T } from '../ui';

const TONE: Record<DeadlineTone, { fg: string; bg: string; icon: 'time-outline' | 'alert-circle-outline' }> = {
  ok: { get fg() { return colors.green; }, get bg() { return colors.greenSoft; }, icon: 'time-outline' },
  soon: { get fg() { return colors.gold; }, get bg() { return colors.goldSoft; }, icon: 'time-outline' },
  late: { get fg() { return colors.red; }, get bg() { return colors.redSoft; }, icon: 'alert-circle-outline' },
};

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function ReplyDeadline({ e }: { e: DeadlineInput }) {
  const now = useNow(60_000);
  const label = deadlineLabel(e, now);
  if (!label) return null;
  const t = TONE[label.tone];
  return (
    <View
      accessibilityLabel={label.text}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: t.bg, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 }}
    >
      <Ionicons name={t.icon} size={14} color={t.fg} />
      <T kind="caption" style={{ color: t.fg }}>{label.text}</T>
    </View>
  );
}
