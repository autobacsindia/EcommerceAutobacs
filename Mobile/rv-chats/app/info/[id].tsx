/**
 * Chat info: who is in it, notifications for this chat (the same setting as
 * the web — "All", "@mentions only", "Off"), pinned messages and shared files.
 */
import { useMemo } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import type { Channel, NotifyLevel, Person } from '../../src/api/types';
import { channelIcon } from '../../src/chat/ChannelRow';
import { useChannel, NO_PEOPLE, usePeople } from '../../src/chat/hooks';
import { openChatFile } from '../../src/chat/openFile';
import { channelSubtitle } from '../../src/lib/channels';
import { fileIcon, prettySize } from '../../src/lib/files';
import { listTime } from '../../src/lib/format';
import { keys } from '../../src/state/keys';
import { colors, font, spacing } from '../../src/theme';
import { Card, Li, Loading, Screen, Segmented, T } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';

export default function ChatInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const channel = useChannel(id);
  const people = usePeople().data ?? NO_PEOPLE;
  const hasMemberList = channel?.kind === 'space' && channel.audience === 'members';
  const members = useQuery({ queryKey: keys.members(id), queryFn: () => api.members(id), enabled: !!hasMemberList });
  const pins = useQuery({ queryKey: keys.pins(id), queryFn: () => api.pins(id) });
  const files = useQuery({ queryKey: keys.files(id), queryFn: () => api.files(id) });

  const groupPeople = useMemo<Person[]>(() => {
    if (!channel) return [];
    if (hasMemberList) return members.data ?? [];
    if (channel.group) return people.filter((p) => channel.memberIds?.includes(p.id));
    return channel.partner ? [channel.partner] : [];
  }, [channel, hasMemberList, members.data, people]);

  if (!channel) return <Loading />;

  const setNotify = (notify: NotifyLevel) => {
    const before = channel.notify;
    // A per-person preference, not money: shown at once, put back if refused.
    qc.setQueryData<Channel[]>(keys.channels, (l) => l?.map((c) => (c.id === id ? { ...c, notify } : c)));
    api.setNotify(id, notify).catch((e) => {
      qc.setQueryData<Channel[]>(keys.channels, (l) => l?.map((c) => (c.id === id ? { ...c, notify: before } : c)));
      Alert.alert('Not changed', errorMessage(e));
    });
  };

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: spacing.md }}>
        <Avatar name={channel.name} url={channel.partner?.avatarUrl} icon={channelIcon(channel)} size={72} />
        <T kind="h1" style={{ textAlign: 'center' }}>{channel.name}</T>
        {channelSubtitle(channel) ? <T kind="small" style={{ textAlign: 'center' }}>{channelSubtitle(channel)}</T> : null}
      </View>

      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">Notifications</T>
        <Segmented<NotifyLevel>
          value={channel.notify}
          onChange={setNotify}
          options={[
            { value: 'all', label: 'All' },
            { value: 'mentions', label: '@ only' },
            { value: 'off', label: 'Off' },
          ]}
        />
        <T kind="small">
          {channel.notify === 'all'
            ? 'You get a notification for every new message.'
            : channel.notify === 'mentions'
              ? 'Only when someone @mentions you or your team.'
              : 'No notifications from this chat. It still shows unread.'}{' '}
          Same setting as on the website.
        </T>
      </Card>

      {groupPeople.length ? (
        <Card>
          <T kind="h2">{channel.kind === 'dm' && !channel.group ? 'About' : `People (${groupPeople.length})`}</T>
          {groupPeople.map((p, i) => (
            <Li key={p.id} last={i === groupPeople.length - 1}>
              <View style={styles.person}>
                <Avatar name={p.name} url={p.avatarUrl} size={34} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{p.name}</Text>
                  <Text style={styles.sub}>{[p.teamLabel, p.isHead ? 'Head' : null].filter(Boolean).join(' · ')}</Text>
                </View>
              </View>
            </Li>
          ))}
        </Card>
      ) : null}

      <Card>
        <T kind="h2">Pinned</T>
        {pins.isPending ? <T kind="small">Loading…</T> : !pins.data?.length ? <T kind="small">Nothing pinned.</T> : null}
        {(pins.data ?? []).map((m, i, all) => (
          <Li key={m.id} last={i === all.length - 1}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{m.sender?.name ?? 'Autobacs update'}</Text>
              <Text style={styles.sub} numberOfLines={2}>{m.text || '📎 File'}</Text>
            </View>
          </Li>
        ))}
      </Card>

      <Card>
        <T kind="h2">Files</T>
        {files.isPending ? <T kind="small">Loading…</T> : !files.data?.files.length ? <T kind="small">No files shared yet.</T> : null}
        {(files.data?.files ?? []).slice(0, 30).map((f, i, all) => (
          <Li key={f.id} last={i === all.length - 1}>
            <Pressable style={styles.person} onPress={() => void openChatFile(f).catch((e) => Alert.alert('Could not open', errorMessage(e)))} accessibilityRole="button">
              <Ionicons name={fileIcon(f.mime)} size={22} color={colors.green} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{f.name}</Text>
                <Text style={styles.sub}>{[prettySize(f.size), f.sharedBy?.name, listTime(f.sharedAt)].filter(Boolean).join(' · ')}</Text>
              </View>
            </Pressable>
          </Li>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 },
  name: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
