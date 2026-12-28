/** "Seen by" as WhatsApp's Message info: who has read it, and who has not opened it yet. */
import { ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Message, Person } from '../api/types';
import { clock, dayLabel } from '../lib/format';
import { colors, font, spacing } from '../theme';
import { ErrorState, Loading } from '../ui';
import { Avatar } from '../ui/chat';
import { Sheet } from '../ui/Sheet';
import { Text } from '../ui/selectable';

export function SeenSheet({ m, onClose }: { m: Message; onClose: () => void }) {
  // Asked while it is open, and again every few seconds: someone may read it as you look.
  const q = useQuery({ queryKey: ['seen', m.id], queryFn: () => api.seenBy(m.id), staleTime: 0, refetchInterval: 8000 });
  return (
    <Sheet title="Message info" onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: spacing.md }}>
        <Text style={styles.sent}>Sent {dayLabel(m.createdAt)}, {clock(m.createdAt)}</Text>
        {q.isPending ? <Loading /> : q.isError && !q.data ? (
          <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>
        ) : (
          <>
            <People title={`Read by ${q.data.seen.length}`} icon="checkmark-done" tint={colors.read} people={q.data.seen} none="Nobody has read it yet." />
            {q.data.notSeen.length ? (
              <People title={`Not opened yet (${q.data.notSeen.length})`} icon="checkmark" tint={colors.muted} people={q.data.notSeen} none="" />
            ) : null}
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

function People({ title, icon, tint, people, none }: { title: string; icon: 'checkmark-done' | 'checkmark'; tint: string; people: Person[]; none: string }) {
  return (
    <View>
      <View style={styles.head}>
        <Ionicons name={icon} size={18} color={tint} />
        <Text style={styles.title}>{title}</Text>
      </View>
      {people.length === 0 ? <Text style={styles.sent}>{none}</Text> : null}
      {people.map((p) => (
        <View key={p.id} style={styles.row}>
          <Avatar name={p.name} url={p.avatarUrl} size={36} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
            {p.teamLabel ? <Text style={styles.team}>{p.teamLabel}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sent: { fontFamily: font.regular, fontSize: 13, color: colors.muted, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: 4 },
  title: { fontFamily: font.bold, fontSize: 14, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 7 },
  name: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  team: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
