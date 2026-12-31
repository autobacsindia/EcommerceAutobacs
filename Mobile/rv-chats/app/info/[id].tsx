/**
 * Chat info: who is in it, notifications for this chat (the same setting as
 * the web — "All", "@mentions only", "Off"), pinned messages and shared files.
 */
import { useMemo, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import type { GroupRule, JoinRule, NotifyLevel, Person } from '../../src/api/types';
import { channelIcon } from '../../src/chat/ChannelRow';
import { useChannel, useChannels, useMute, useSetNotify, NO_PEOPLE, usePeople } from '../../src/chat/hooks';
import { plainText } from '../../src/lib/richText';
import { PersonSheet } from '../../src/chat/PersonSheet';
import { useLastSeen, useOnline } from '../../src/chat/presence';
import { openPhotos } from '../../src/chat/PhotoViewer';
import { channelPhoto, channelSubtitle, dmPartnerId } from '../../src/lib/channels';
import { lastSeenLabel } from '../../src/lib/format';
import { messageParams } from '../../src/lib/openView';
import { JOIN_RULES, joinRuleText, personActions, type PersonAction } from '../../src/lib/groupMembers';
import { isMuted, mutedLine } from '../../src/lib/mute';
import { keys } from '../../src/state/keys';
import { colors, font, spacing } from '../../src/theme';
import { Card, ErrorState, Li, Loading, Screen, Segmented, T } from '../../src/ui';
import { Avatar, ChatImage } from '../../src/ui/chat';
import { showMenu } from '../../src/ui/menu';
import { useMe } from '../../src/auth/session';
import { Pressable, Text } from '../../src/ui/selectable';

const RULES: { value: GroupRule; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'admins', label: 'Only admins' },
];

export default function ChatInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const me = useMe();
  const channel = useChannel(id);
  const people = usePeople().data ?? NO_PEOPLE;
  // Every group has a member list. A built-in chat's people come from the team; only the admin changes them.
  const hasMemberList = channel?.kind === 'space';
  const custom = hasMemberList && channel.audience === 'members';
  const members = useQuery({ queryKey: keys.members(id), queryFn: () => api.members(id), enabled: !!hasMemberList });
  const settings = useQuery({ queryKey: keys.groupSettings(id), queryFn: () => api.groupSettings(id), enabled: !!hasMemberList && !!(channel?.canRunGroup || channel?.canManageMembers) });
  const pins = useQuery({ queryKey: keys.pins(id), queryFn: () => api.pins(id) });
  const files = useQuery({ queryKey: keys.files(id), queryFn: () => api.files(id) });

  const groupPeople = useMemo<Person[]>(() => {
    if (!channel) return [];
    if (hasMemberList) return members.data ?? [];
    if (channel.group) return people.filter((p) => channel.memberIds?.includes(p.id));
    return channel.partner ? [channel.partner] : [];
  }, [channel, hasMemberList, members.data, people]);

  const channelsQ = useChannels();
  const changeNotify = useSetNotify();
  const mute = useMute();
  const online = useOnline();
  const lastSeen = useLastSeen();
  const [person, setPerson] = useState<Person | null>(null);
  if (!channel) {
    // Not in my list (removed from the space) or the list failed: say so, never spin forever.
    if (channelsQ.isPending) return <Loading />;
    return (
      <Screen>
        <ErrorState
          message={channelsQ.isError ? errorMessage(channelsQ.error) : 'This chat is not in your list any more.'}
          onRetry={() => void channelsQ.refetch()}
        />
      </Screen>
    );
  }

  const manage = hasMemberList && channel.canManageMembers;
  const automatic = !!settings.data?.automatic;
  const membersChanged = (list: Person[]) => {
    qc.setQueryData(keys.members(id), list);
    return Promise.all([qc.invalidateQueries({ queryKey: keys.channels }), qc.invalidateQueries({ queryKey: keys.groupSettings(id) })]);
  };
  const remove = (p: Person) =>
    Alert.alert(`Remove ${p.name}?`, `They stop seeing this group and its messages.${automatic && !p.added ? ' They stay out, even though their team is in it, until you put them back.' : ''}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          api.removeMember(id, p.id)
            .then(membersChanged)
            .catch((e) => Alert.alert('Not removed', errorMessage(e)));
        },
      },
    ]);

  const run = hasMemberList && !!channel.canRunGroup;
  const iRunIt = !!members.data?.find((p) => p.id === me.userId)?.groupAdmin;
  const adminChange = (change: Promise<Person[]>) =>
    void change
      .then(membersChanged)
      .catch((e) => Alert.alert('Not changed', errorMessage(e)));
  const handOver = (p: Person) =>
    Alert.alert(`Hand over to ${p.name}?`, 'They become a group admin and you stop being one. You stay in the group.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Hand over', onPress: () => adminChange(api.handOverGroup(id, p.id)) },
    ]);
  const actionsFor = (p: Person) => personActions(p, { meId: me.userId, run, manage: !!manage, iRunIt, automatic });
  const personMenu = (p: Person) => {
    const items: Record<PersonAction, { label: string; destructive?: boolean; run: () => void }> = {
      'admin-on': { label: 'Make group admin', run: () => adminChange(api.setGroupAdmin(id, p.id, true)) },
      'admin-off': { label: 'Remove as group admin', run: () => adminChange(api.setGroupAdmin(id, p.id, false)) },
      'mod-on': { label: 'Make moderator', run: () => adminChange(api.setModerator(id, p.id, true)) },
      'mod-off': { label: 'Remove as moderator', run: () => adminChange(api.setModerator(id, p.id, false)) },
      handover: { label: 'Hand over the group', run: () => handOver(p) },
      remove: { label: 'Remove from group', destructive: true, run: () => remove(p) },
    };
    showMenu(actionsFor(p).map((a) => items[a]));
  };
  const answer = (p: Person, accept: boolean) =>
    void api.answerJoin(id, p.id, accept)
      .catch((e) => Alert.alert('Not saved', errorMessage(e)))
      // Also after a refusal: someone else may have answered first.
      .finally(() => void Promise.all([keys.members(id), keys.groupSettings(id), keys.channels].map((queryKey) => qc.invalidateQueries({ queryKey }))));
  const setJoin = (whoJoins: JoinRule) => {
    const save = () => setRule({ whoJoins });
    // Joining shows the old messages too, so opening a group is asked about first.
    if (whoJoins === 'invite') save();
    else Alert.alert('Open this group?', `${joinRuleText(whoJoins)} People who get in can read its older messages.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Open it', onPress: save }]);
  };
  const setRule = (rule: { whoPosts?: GroupRule; whoEdits?: GroupRule; whoJoins?: JoinRule }) =>
    void api.updateSpace(id, rule)
      .then(() => Promise.all([qc.invalidateQueries({ queryKey: keys.groupSettings(id) }), qc.invalidateQueries({ queryKey: keys.channels })]))
      .catch((e) => Alert.alert('Not changed', errorMessage(e)));
  const deleteGroup = () =>
    Alert.alert(`Delete ${channel.name} for everyone?`, 'It disappears from everyone’s chat list. The company admin can bring it back.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          api.deleteGroup(id)
            .then(() => {
              router.dismissAll();
              void qc.invalidateQueries({ queryKey: keys.channels });
            })
            .catch((e) => Alert.alert('Not deleted', errorMessage(e)));
        },
      },
    ]);

  const leave = () =>
    Alert.alert(`Leave ${channel.name}?`, 'You stop seeing this group and its messages. The admin or a team head can add you again.', [
      { text: 'Stay', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: () => {
          api.leaveSpace(id)
            .then(() => {
              // Back to the list first: this chat's screens have nothing to show any more.
              router.dismissAll();
              void qc.invalidateQueries({ queryKey: keys.channels });
            })
            .catch((e) => Alert.alert('Could not leave', errorMessage(e)));
        },
      },
    ]);

  const photo = channelPhoto(channel);
  const partner = dmPartnerId(channel);
  const seen = partner ? (online.has(partner) ? 'online' : lastSeenLabel(lastSeen[partner])) : '';
  const setNotify = (notify: NotifyLevel) => changeNotify(channel, notify);
  const recent = (files.data?.files ?? []).filter((f) => !f.deleted && f.mime.startsWith('image/')).slice(0, 4);

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: spacing.md }}>
        <Pressable
          disabled={!photo}
          onPress={() => openPhotos([{ url: photo!, name: `${channel.name}.jpg`, mime: 'image/jpeg', by: channel.name }])}
          accessibilityRole={photo ? 'imagebutton' : undefined}
          accessibilityLabel={photo ? `${channel.name}’s photo` : undefined}
        >
          <Avatar name={channel.name} url={photo} icon={channelIcon(channel)} size={88} />
        </Pressable>
        <T kind="h1" style={{ textAlign: 'center' }}>{channel.name}</T>
        {channelSubtitle(channel) ? <T kind="small" style={{ textAlign: 'center' }}>{channelSubtitle(channel)}</T> : null}
        {seen ? <T kind="small" style={{ textAlign: 'center' }}>{seen}</T> : null}
        {channel.partner?.status?.text ? <T kind="small" style={{ textAlign: 'center', fontStyle: 'italic' }}>“{channel.partner.status.text}”</T> : null}
        {channel.description && channel.description !== channelSubtitle(channel) ? <T style={{ textAlign: 'center' }}>{channel.description}</T> : null}
        {(hasMemberList && channel.canEditDetails) || manage ? (
          <Pressable onPress={() => router.push({ pathname: '/edit-group/[id]', params: { id } })} hitSlop={8} accessibilityRole="button">
            <Text style={styles.addText}>Edit group</Text>
          </Pressable>
        ) : null}
      </View>

      <Card>
        <Pressable style={styles.addRow} onPress={() => router.push({ pathname: '/search-chat/[id]', params: { id } })} accessibilityRole="button">
          <Ionicons name="search" size={20} color={colors.greenText} />
          <Text style={styles.addText}>Search this chat</Text>
        </Pressable>
        <Pressable style={styles.addRow} onPress={() => router.push({ pathname: '/media/[id]', params: { id } })} accessibilityRole="button">
          <Ionicons name="images-outline" size={20} color={colors.greenText} />
          <Text style={[styles.addText, { flex: 1 }]}>Media, links and docs</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
        {recent.length ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {recent.map((f, i) => (
              <ChatImage
                key={f.id}
                url={f.url}
                style={{ width: 70, height: 70, borderRadius: 8 }}
                onPress={() => openPhotos(recent.map((p) => ({ url: p.url, name: p.name, mime: p.mime, by: p.sharedBy?.name, at: p.sharedAt, messageId: p.messageId })), i)}
              />
            ))}
          </View>
        ) : null}
      </Card>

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
              : mutedLine(channel) || 'No notifications from this chat. It still shows unread.'}{' '}
          Same setting as on the website.
        </T>
        <Pressable style={styles.addRow} onPress={() => mute(channel)} accessibilityRole="button">
          <Ionicons name={isMuted(channel) ? 'volume-high-outline' : 'volume-mute-outline'} size={20} color={colors.greenText} />
          <Text style={styles.addText}>{isMuted(channel) ? 'Unmute' : 'Mute for a while'}</Text>
        </Pressable>
      </Card>

      {manage && settings.data?.requests.length ? (
        <Card>
          <T kind="h2">{`Asked to join (${settings.data.requests.length})`}</T>
          {settings.data.requests.map((p, i, all) => (
            <Li key={p.id} last={i === all.length - 1}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{p.name}</Text>
                <Text style={styles.sub}>{p.teamLabel ?? ''}</Text>
              </View>
              <Pressable onPress={() => answer(p, false)} style={styles.small} accessibilityRole="button" accessibilityLabel={`Do not let ${p.name} in`}>
                <Text style={[styles.addText, { color: colors.muted }]}>Not now</Text>
              </Pressable>
              <Pressable onPress={() => answer(p, true)} style={styles.small} accessibilityRole="button" accessibilityLabel={`Let ${p.name} in`}>
                <Text style={styles.addText}>Let in</Text>
              </Pressable>
            </Li>
          ))}
        </Card>
      ) : null}
      {groupPeople.length ? (
        <Card>
          <T kind="h2">{channel.kind === 'dm' && !channel.group ? 'About' : `People (${groupPeople.length})`}</T>
          {automatic ? <T kind="small">These people come from the team. You can still add someone or take someone out.</T> : null}
          {manage ? (
            <Pressable
              onPress={() => router.push({ pathname: '/add-members/[id]', params: { id } })}
              style={styles.addRow}
              accessibilityRole="button"
            >
              <Ionicons name="person-add-outline" size={20} color={colors.greenText} />
              <Text style={styles.addText}>Add people</Text>
            </Pressable>
          ) : null}
          {groupPeople.map((p, i) => (
            <Li key={p.id} last={i === groupPeople.length - 1}>
              <Pressable style={styles.person} onPress={() => setPerson(p)} accessibilityRole="button" accessibilityLabel={`About ${p.name}`}>
                <Avatar name={p.name} url={p.avatarUrl} size={34} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{p.name}{p.id === me.userId ? ' (you)' : ''}</Text>
                  <Text style={styles.sub}>{[p.teamLabel, p.isHead ? 'Head' : null, p.groupAdmin ? 'Group admin' : p.moderator ? 'Moderator' : null, p.added ? 'Added by admin' : null].filter(Boolean).join(' · ')}</Text>
                </View>
              </Pressable>
              {run && actionsFor(p).length ? (
                <Pressable onPress={() => personMenu(p)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Options for ${p.name}`}>
                  <Ionicons name="ellipsis-vertical" size={20} color={colors.muted} />
                </Pressable>
              ) : actionsFor(p).includes('remove') ? (
                <Pressable onPress={() => remove(p)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${p.name} from the group`}>
                  <Ionicons name="remove-circle-outline" size={22} color={colors.bad} />
                </Pressable>
              ) : null}
            </Li>
          ))}
        </Card>
      ) : null}

      {settings.data?.takenOut.length ? (
        <Card>
          <T kind="h2">Taken out</T>
          {settings.data.takenOut.map((p, i, all) => (
            <Li key={p.id} last={i === all.length - 1}>
              <Text style={[styles.name, { flex: 1 }]}>{p.name}</Text>
              <Pressable onPress={() => adminChange(api.addMembers(id, [p.id]))} style={styles.small} accessibilityRole="button" accessibilityLabel={`Put ${p.name} back`}>
                <Text style={styles.addText}>Put back</Text>
              </Pressable>
            </Li>
          ))}
        </Card>
      ) : null}

      <Card>
        <T kind="h2">Pinned</T>
        {pins.isPending ? <T kind="small">Loading…</T> : pins.isError ? <T kind="small">Could not load pins. {errorMessage(pins.error)}</T> : !pins.data?.length ? <T kind="small">Nothing pinned.</T> : null}
        {(pins.data ?? []).map((m, i, all) => (
          <Li key={m.id} last={i === all.length - 1}>
            <Pressable
              style={{ flex: 1 }}
              accessibilityRole="button"
              accessibilityHint="Opens the message in the chat"
              onPress={() => router.push({ pathname: '/chat/[id]', params: messageParams(m, id) })}
            >
              <Text style={styles.name} numberOfLines={1}>{m.sender?.name ?? 'Autobacs update'}</Text>
              <Text style={styles.sub} numberOfLines={2}>{plainText(m.text) || '📎 File'}</Text>
            </Pressable>
          </Li>
        ))}
      </Card>
      {settings.data?.canOpenUp ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">Joining</T>
          <T kind="small">Who at work can find and join it</T>
          <Segmented<JoinRule> value={settings.data.whoJoins} onChange={setJoin} options={JOIN_RULES} />
          <T kind="small">{joinRuleText(settings.data.whoJoins)}</T>
        </Card>
      ) : null}
      {run && settings.data ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">Group settings</T>
          <T kind="small">Who can send messages</T>
          <Segmented<GroupRule> value={settings.data.whoPosts} onChange={(whoPosts) => setRule({ whoPosts })} options={RULES} />
          <T kind="small">Who can change the name, photo and description</T>
          <Segmented<GroupRule> value={settings.data.whoEdits} onChange={(whoEdits) => setRule({ whoEdits })} options={RULES} />
        </Card>
      ) : null}
      {run && custom ? (
        <Card>
          <Pressable style={styles.addRow} onPress={deleteGroup} accessibilityRole="button">
            <Ionicons name="trash-outline" size={20} color={colors.bad} />
            <Text style={[styles.addText, { color: colors.bad }]}>Delete group</Text>
          </Pressable>
        </Card>
      ) : null}
      {channel.canLeave ? (
        <Card>
          <Pressable style={styles.addRow} onPress={leave} accessibilityRole="button">
            <Ionicons name="exit-outline" size={20} color={colors.bad} />
            <Text style={[styles.addText, { color: colors.bad }]}>Leave group</Text>
          </Pressable>
        </Card>
      ) : null}
      {person ? <PersonSheet person={person} meId={me.userId} onClose={() => setPerson(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 10 },
  addText: { fontFamily: font.bold, fontSize: 15, color: colors.greenText },
  small: { paddingHorizontal: 10, paddingVertical: 8 },
  name: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
