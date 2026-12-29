/**
 * "Google Meet call" for a group or space, the same steps as the website: make
 * a meeting in Google Meet, paste its link here, share it in the chat and,
 * where allowed, keep it as this chat's call link.
 */
import { useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { Channel } from '../api/types';
import { callMessage, isMeetLink, mustSaveLink, NEW_MEET } from '../lib/meet';
import { keys } from '../state/keys';
import { colors, font, spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { Sheet } from '../ui/Sheet';
import { Pressable, Text } from '../ui/selectable';

export const openMeet = (url: string): void =>
  void Linking.openURL(url).catch(() => Alert.alert('Could not open Google Meet', 'Check that this phone has a browser or the Google Meet app, then try again.'));

export function MeetSheet({ channel, onShare, onClose }: { channel: Channel; onShare: (text: string) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(channel.meetUrl ?? '');
  const [keep, setKeep] = useState(!!channel.canSetMeet && !channel.meetUrl);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const clean = url.trim();
  const valid = isMeetLink(clean);

  const save = async (next: string | null) => {
    const res = await api.setMeet(channel.id, next);
    qc.setQueryData<Channel[]>(keys.channels, (l) => l?.map((c) => (c.id === res.channelId ? { ...c, meetUrl: res.meetUrl } : c)));
  };
  const run = async (what: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await what();
      onClose();
    } catch (e) {
      setProblem(errorMessage(e));
      setBusy(false);
    }
  };
  const share = () =>
    run(async () => {
      if (mustSaveLink(channel, clean, keep)) await save(clean);
      onShare(callMessage(clean));
    });

  return (
    <Sheet title="Google Meet call" onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <T>1. Start a new meeting. It opens in Google Meet.</T>
        <Button label="New Google Meet" icon="open-outline" onPress={() => openMeet(NEW_MEET)} />
        <Field
          label="2. Copy its link from Meet and paste it here"
          value={url}
          onChangeText={setUrl}
          placeholder="https://meet.google.com/abc-defg-hij"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          error={clean && !valid ? 'That isn’t a Google Meet link (it looks like meet.google.com/abc-defg-hij).' : undefined}
        />
        {channel.canSetMeet ? (
          <Pressable onPress={() => setKeep((v) => !v)} style={styles.keep} accessibilityRole="checkbox" accessibilityState={{ checked: keep }}>
            <Ionicons name={keep ? 'checkbox' : 'square-outline'} size={22} color={keep ? colors.green : colors.muted} />
            <Text style={styles.keepText}>Keep this as the call link for this chat</Text>
          </Pressable>
        ) : null}
        {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
        <Button label="Share in chat" variant="primary" loading={busy} disabled={!valid} onPress={() => void share()} />
        {channel.meetUrl && channel.canSetMeet ? (
          <Button label="Remove saved link" variant="danger" disabled={busy} onPress={() => void run(() => save(null))} />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.md },
  keep: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  keepText: { flex: 1, fontFamily: font.medium, fontSize: 14.5, color: colors.ink },
});
