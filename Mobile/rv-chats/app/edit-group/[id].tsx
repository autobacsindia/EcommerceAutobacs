/** Edit a group (its admins, a team head in it, or everyone where the group allows it — the server checks again): its photo, name and description. */
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { channelIcon } from '../../src/chat/ChannelRow';
import { useChannel } from '../../src/chat/hooks';
import { pickPhoto } from '../../src/chat/pickPhoto';
import { spaceNameProblem } from '../../src/lib/channels';
import { keys } from '../../src/state/keys';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, Loading, T } from '../../src/ui';
import { Avatar } from '../../src/ui/chat';
import { showMenu } from '../../src/ui/menu';

export default function EditGroup() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const channel = useChannel(id);
  const [name, setName] = useState<string | null>(null);
  const [about, setAbout] = useState<string | null>(null);
  const [busy, setBusy] = useState<'photo' | 'save' | null>(null);
  if (!channel) return <Loading />;
  if (!(channel.canEditDetails ?? channel.canManageMembers)) return <View style={{ padding: spacing.lg }}><T>Only a group admin or a team head in this group can change it.</T></View>;

  const shownName = name ?? channel.name;
  const shownAbout = about ?? channel.description;
  const problem = spaceNameProblem(shownName);
  const changed = shownName.trim() !== channel.name || shownAbout.trim() !== channel.description;
  const refresh = () => qc.invalidateQueries({ queryKey: keys.channels });

  const photo = async (change: () => Promise<boolean>) => {
    try {
      if (await change()) await refresh();
    } catch (e) {
      Alert.alert('Photo not changed', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const upload = (camera: boolean) =>
    photo(async () => {
      const f = await pickPhoto(camera);
      if (!f) return false;
      setBusy('photo');
      await api.setSpacePhoto(id, f);
      return true;
    });
  const photoMenu = () =>
    showMenu([
      ...(Platform.OS !== 'web' ? [{ label: 'Take a photo', run: () => void upload(true) }] : []),
      { label: 'Choose from gallery', run: () => void upload(false) },
      ...(channel.photoUrl
        ? [{ label: 'Remove photo', destructive: true, run: () => void photo(async () => { setBusy('photo'); await api.removeSpacePhoto(id); return true; }) }]
        : []),
    ]);

  const save = async () => {
    if (problem || busy) return;
    setBusy('save');
    try {
      await api.updateSpace(id, { name: shownName.trim(), description: shownAbout.trim() });
      await refresh();
      router.back();
    } catch (e) {
      Alert.alert('Not saved', errorMessage(e));
      setBusy(null);
    }
  };

  return (
    <KeyboardAwareScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Pressable onPress={photoMenu} disabled={!!busy} style={[styles.photo, busy === 'photo' && { opacity: 0.5 }]} accessibilityRole="button" accessibilityLabel="Change group photo">
        <Avatar name={channel.name} url={channel.photoUrl} icon={channelIcon(channel)} size={96} />
        <T kind="small" style={{ color: colors.greenText }}>{busy === 'photo' ? 'Saving…' : channel.photoUrl ? 'Change photo' : 'Add a photo'}</T>
      </Pressable>
      <T kind="small">Name (saved in small letters with dashes, e.g. delhi-installs)</T>
      <TextInput value={shownName} onChangeText={setName} style={styles.input} maxLength={60} autoCapitalize="none" accessibilityLabel="Group name" />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <T kind="small">Description</T>
      <TextInput
        value={shownAbout} onChangeText={setAbout} style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]} maxLength={1000} multiline
        placeholder="What is it for? (optional)" placeholderTextColor={colors.muted} accessibilityLabel="Group description"
      />
      <Button label="Save" variant="primary" loading={busy === 'save'} disabled={!changed || !!problem || !!busy} onPress={() => void save()} />
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: spacing.lg, gap: spacing.sm },
  photo: { alignSelf: 'center', alignItems: 'center', gap: 6, marginBottom: spacing.sm },
  input: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10,
    fontFamily: font.regular, fontSize: 15.5, color: colors.ink, marginBottom: spacing.sm,
  },
});
