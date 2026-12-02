/** Me: who is signed in, starred messages, notification help, and sign out. */
import { useMemo } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useMe, useSession } from '../../src/auth/session';
import { NO_PEOPLE, usePeople } from '../../src/chat/hooks';
import { spacing } from '../../src/theme';
import { Button, Card, Screen, T } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';

export default function MeScreen() {
  const me = useMe();
  const { signOut } = useSession();
  const people = usePeople().data ?? NO_PEOPLE;
  const person = useMemo(() => people.find((p) => p.id === me.userId), [people, me.userId]);

  const confirm = () =>
    Alert.alert('Sign out?', 'You will stop getting chat notifications on this phone.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <Screen>
      <Card style={{ alignItems: 'center', gap: 6 }}>
        <Avatar name={person?.name ?? '?'} url={person?.avatarUrl} size={64} />
        <T kind="h1">{person?.name ?? ''}</T>
        <T kind="small">{[person?.teamLabel, person?.isHead ? 'Head' : null].filter(Boolean).join(' · ')}</T>
        {person?.status?.text ? <T kind="small" style={{ textAlign: 'center' }}>{`“${person.status.text}”`}</T> : null}
      </Card>
      <Button label="Edit profile — photo, name, status" variant="outline" icon="create-outline" onPress={() => router.push('/profile')} />
      <Button label="Starred messages" variant="outline" icon="star-outline" onPress={() => router.push('/starred')} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">Notifications</T>
        <T kind="small">
          You get a notification for new messages. To quieten one chat, open it, tap its name, and choose “@ only” or “Off” —
          the same setting works on the website.
        </T>
        {Platform.OS !== 'web' ? <Button label="Phone notification settings" icon="settings-outline" onPress={() => void Linking.openSettings()} /> : null}
      </Card>
      <View style={{ gap: spacing.sm }}>
        <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={confirm} />
        <T kind="caption" style={{ textAlign: 'center' }}>RV Chats {Constants.expoConfig?.version ?? ''}</T>
      </View>
    </Screen>
  );
}
