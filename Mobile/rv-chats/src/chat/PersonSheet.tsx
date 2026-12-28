/** Tap a person (their name or photo in a group): who they are, and Message / Voice / Video. */
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Person } from '../api/types';
import { useCalls } from '../calls/CallProvider';
import { useFeature } from '../featureFlags';
import { keys } from '../state/keys';
import { colors, font, spacing } from '../theme';
import { Avatar } from '../ui/chat';
import { Sheet } from '../ui/Sheet';
import { NO_PEOPLE, usePeople } from './hooks';
import { openPhotos } from './PhotoViewer';
import { lastSeenLabel } from '../lib/format';
import { useLastSeen, useOnline } from './presence';
import { Pressable, Text } from '../ui/selectable';

export function PersonSheet({ person, meId, onClose }: { person: Person; meId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const calls = useCalls();
  const callsOn = useFeature('calls');
  const online = useOnline();
  const lastSeen = useLastSeen();
  const [busy, setBusy] = useState(false);
  const people = usePeople().data ?? NO_PEOPLE;
  // The people list has their newest name, photo and status; a message keeps what it was sent with.
  const p = people.find((x) => x.id === person.id);
  const shown = p ?? person;
  const reachable = !!p && shown.id !== meId;

  const go = (then: (channelId: string) => void) => {
    if (busy) return;
    setBusy(true);
    api.openDm([shown.id])
      .then(async (c) => {
        await qc.invalidateQueries({ queryKey: keys.channels });
        onClose();
        then(c.id);
      })
      .catch((e) => {
        setBusy(false);
        Alert.alert('Could not open the chat', errorMessage(e));
      });
  };

  return (
    <Sheet title={shown.id === meId ? 'You' : shown.name} onClose={onClose}>
      <View style={styles.wrap}>
        <Pressable
          disabled={!shown.avatarUrl}
          onPress={() => {
            onClose();
            openPhotos([{ url: shown.avatarUrl, name: `${shown.name}.jpg`, mime: 'image/jpeg', by: shown.name }]);
          }}
          accessibilityRole={shown.avatarUrl ? 'imagebutton' : undefined}
          accessibilityLabel={shown.avatarUrl ? `${shown.name}’s photo` : undefined}
        >
          <Avatar name={shown.name} url={shown.avatarUrl} size={88} />
        </Pressable>
        <Text style={styles.name}>{shown.name}</Text>
        <Text style={styles.sub}>
          {[shown.teamLabel, shown.isHead ? 'Head' : null, online.has(shown.id) ? 'online' : null].filter(Boolean).join(' · ') || (p ? '' : 'No longer on the team')}
        </Text>
        {!online.has(shown.id) && lastSeen[shown.id] && shown.id !== meId ? <Text style={styles.sub}>{lastSeenLabel(lastSeen[shown.id])}</Text> : null}
        {shown.status?.text ? <Text style={styles.status}>“{shown.status.text}”</Text> : null}
        {reachable ? (
          <View style={[styles.actions, busy && { opacity: 0.5 }]}>
            <Action icon="chatbubble-outline" label="Message" onPress={() => go((id) => router.push({ pathname: '/chat/[id]', params: { id } }))} />
            {callsOn && calls && !calls.busy ? (
              <>
                <Action icon="call-outline" label="Voice" onPress={() => go((id) => void calls.start(id, 'audio'))} />
                <Action icon="videocam-outline" label="Video" onPress={() => go((id) => void calls.start(id, 'video'))} />
              </>
            ) : null}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

function Action({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={colors.greenText} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 4, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  name: { fontFamily: font.heading, fontSize: 19, color: colors.ink, marginTop: spacing.sm, textAlign: 'center' },
  sub: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center' },
  status: { fontFamily: font.regular, fontSize: 14, fontStyle: 'italic', color: colors.ink2, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  action: { width: 92, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line, alignItems: 'center', gap: 4 },
  actionText: { fontFamily: font.medium, fontSize: 13, color: colors.greenText },
});
