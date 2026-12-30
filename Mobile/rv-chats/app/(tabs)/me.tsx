/** Me: who is signed in, edit profile, switch / add accounts, starred messages, notification help, and sign out. */
import { useEffect, useMemo, useState } from 'react';
import { Alert, AppState, Linking, Platform, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useMe, useSession } from '../../src/auth/session';
import { NO_PEOPLE, usePeople } from '../../src/chat/hooks';
import { unsentWarning } from '../../src/lib/outbox';
import { colors, font, spacing } from '../../src/theme';
import { MAX_ACCOUNTS } from '../../src/auth/accounts';
import { useCalls } from '../../src/calls/CallProvider';
import { errorMessage } from '../../src/api';
import { Button, Card, Screen, T } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';
import { pushPermission, registerForPush, type PushPermission } from '../../src/push/push';
import { useFeature } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

export default function MeScreen() {
  // Feature switch "Starred" (Developer head).
  const starredOn = useFeature('starred');
  const me = useMe();
  const { signOut, accounts, switchTo, addAccount, describeMe } = useSession();
  const calls = useCalls();
  const [switching, setSwitching] = useState<string | null>(null);
  const people = usePeople().data ?? NO_PEOPLE;
  const person = useMemo(() => people.find((p) => p.id === me.userId), [people, me.userId]);
  // Keep the switcher's name and photo for this account up to date.
  useEffect(() => {
    if (person) describeMe({ name: person.name, avatarUrl: person.avatarUrl || null });
  }, [person, describeMe]);
  const others = accounts.filter((a) => a.userId !== me.userId);

  const inCall = () => {
    if (!calls?.busy) return false;
    Alert.alert('You are in a call', 'Finish the call first, then switch accounts.');
    return true;
  };
  const switchAccount = async (userId: string) => {
    if (inCall()) return;
    setSwitching(userId);
    try {
      const r = await switchTo(userId);
      if (r === 'password') Alert.alert('Sign in again', 'That account was signed out (its session ended). Sign in with its password.');
    } catch (e) {
      Alert.alert('Could not switch', errorMessage(e));
    } finally {
      setSwitching(null);
    }
  };
  const add = () => {
    if (inCall()) return;
    Alert.alert(
      'Add another account?',
      `You can keep up to ${MAX_ACCOUNTS} staff accounts on this phone and switch with one tap. Anyone who can unlock this phone can open them, so only add accounts on your own phone. Notifications come for the account you are using.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Add account', onPress: () => void addAccount().catch((e) => Alert.alert('Not added', errorMessage(e))) },
      ],
    );
  };

  // Re-checked when the app comes back from the phone's settings.
  const [permission, setPermission] = useState<PushPermission>('unsupported');
  useEffect(() => {
    // The app's start already registers this phone (app/_layout). Here it is only
    // needed when the person has just switched notifications ON in the phone's settings.
    let last: PushPermission | null = null;
    const check = () =>
      void pushPermission().then((p) => {
        setPermission(p);
        if (p === 'granted' && last !== null && last !== 'granted') void registerForPush();
        last = p;
      });
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  const confirm = () => {
    // Signing out mid-call would send the hang-up without (or with the wrong) sign-in.
    if (calls?.busy) {
      Alert.alert('You are in a call', 'Finish the call first, then sign out.');
      return;
    }
    Alert.alert('Sign out?', unsentWarning(me.userId) + (others.length
      ? 'This account is removed from this phone. You will carry on as your other account.'
      : 'You will stop getting chat notifications on this phone.'), [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  return (
    <Screen>
      <Card style={{ alignItems: 'center', gap: 6 }}>
        <Avatar name={person?.name ?? '?'} url={person?.avatarUrl} size={64} />
        <T kind="h1">{person?.name ?? ''}</T>
        <T kind="small">{[person?.teamLabel, person?.isHead ? 'Head' : null].filter(Boolean).join(' · ')}</T>
        {person?.status?.text ? <T kind="small" style={{ textAlign: 'center' }}>{`“${person.status.text}”`}</T> : null}
      </Card>
      <Button label="Edit profile — photo, name, status" variant="outline" icon="create-outline" onPress={() => router.push('/profile')} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">Accounts on this phone</T>
        {others.map((a) => (
          <Pressable
            key={a.userId}
            onPress={() => void switchAccount(a.userId)}
            disabled={!!switching}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 }, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`Switch to ${a.name || 'saved account'}`}
          >
            <Avatar name={a.name || '?'} url={a.avatarUrl} size={36} />
            <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 15, color: colors.ink }} numberOfLines={1}>{a.name || 'Saved account'}</Text>
            <Text style={{ fontFamily: font.bold, fontSize: 13, color: colors.greenText }}>{switching === a.userId ? 'Switching…' : 'Switch'}</Text>
          </Pressable>
        ))}
        {accounts.length < MAX_ACCOUNTS ? (
          <Pressable
            onPress={add}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 }, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel="Add another account"
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="add" size={20} color={colors.green} />
            </View>
            <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 15, color: colors.greenText }}>Add account</Text>
          </Pressable>
        ) : (
          <T kind="small">{`Up to ${MAX_ACCOUNTS} accounts per phone. Sign out of one to add another.`}</T>
        )}
      </Card>
      {starredOn ? <Button label="Starred messages" variant="outline" icon="star-outline" onPress={() => router.push('/starred')} /> : null}
      <Button label="My threads" variant="outline" icon="chatbubbles-outline" onPress={() => router.push('/threads')} />
      {person?.role === 'admin' ? <Button label="Deleted groups" variant="outline" icon="trash-outline" onPress={() => router.push('/deleted-groups')} /> : null}
      <Button label="Settings — dark mode, sounds, text size" variant="outline" icon="settings-outline" onPress={() => router.push('/settings')} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">Notifications</T>
        {permission === 'denied' ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.badSoft, borderRadius: 10, padding: 10 }}>
            <Ionicons name="notifications-off-outline" size={18} color={colors.bad} />
            <T kind="small" style={{ flex: 1, color: colors.bad }}>Notifications are turned off for RV Chat on this phone. Turn them on so you don’t miss messages.</T>
          </View>
        ) : null}
        <T kind="small">
          You get a notification for new messages, with the person’s name and the message. When someone @mentions you or
          replies to you, it says so — even in chats set to “@ only”. To quieten one chat, open it, tap its name, and choose
          “@ only” or “Off” — the same setting works on the website.
        </T>
        {Platform.OS !== 'web' ? <Button label="Phone notification settings" icon="settings-outline" onPress={() => void Linking.openSettings()} /> : null}
      </Card>
      <View style={{ gap: spacing.sm }}>
        <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={confirm} />
        <T kind="caption" style={{ textAlign: 'center' }}>RV Chat {Constants.expoConfig?.version ?? ''}</T>
      </View>
    </Screen>
  );
}
