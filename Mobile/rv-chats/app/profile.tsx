/**
 * Edit profile: my photo, my name and my "About" status — what colleagues see
 * next to my messages, on the website as well as in the app.
 *
 * Only what the server already lets a person change about themselves:
 *  - photo  → POST / DELETE /profile/avatar (the website's "My profile" photo)
 *  - name   → PUT /profile { name } (an allow-list: role, team and email can never be changed here)
 *  - About  → PUT / DELETE /chat/status (the same status the web chat shows), with "clear after"
 * Role, team and other HR details are deliberately not here — HR manages those.
 */
import { useMemo, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { useMe } from '../src/auth/session';
import { NO_PEOPLE, usePeople } from '../src/chat/hooks';
import { CLEAR_AFTER, cleanName, NAME_MAX, STATUS_MAX, STATUS_SUGGESTIONS, statusUntil, type ClearAfter } from '../src/lib/profile';
import { keys } from '../src/state/keys';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, CHROME_FONT_SCALE, Loading } from '../src/ui';
import { Avatar } from '../src/ui/chat';
import { useLayout } from '../src/ui/layout';

export default function EditProfile() {
  const me = useMe();
  const qc = useQueryClient();
  const layout = useLayout();
  const peopleQ = usePeople();
  const person = useMemo(() => (peopleQ.data ?? NO_PEOPLE).find((p) => p.id === me.userId), [peopleQ.data, me.userId]);

  const [name, setName] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [clearAfter, setClearAfter] = useState<ClearAfter>('never');
  const [busy, setBusy] = useState<'photo' | 'name' | 'status' | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);

  if (peopleQ.isPending && !person) return <Loading />;

  const shownName = name ?? person?.name ?? '';
  const shownStatus = status ?? person?.status?.text ?? '';
  const refresh = () => qc.invalidateQueries({ queryKey: keys.people });

  const pickPhoto = async (camera: boolean) => {
    try {
      if (camera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Camera not allowed', 'Allow the camera for RV Chats in your phone settings to take a photo.');
          return;
        }
      }
      const opts: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      };
      const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (r.canceled || !r.assets[0]) return;
      const a = r.assets[0];
      setBusy('photo');
      setPhotoUri(a.uri);
      await api.uploadAvatar({ uri: a.uri, name: a.fileName || 'photo.jpg', mime: a.mimeType || 'image/jpeg' });
      await refresh();
    } catch (e) {
      setPhotoUri(null);
      Alert.alert('Photo not changed', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const removePhoto = () =>
    Alert.alert('Remove your photo?', 'Colleagues will see your initials instead.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy('photo');
          try {
            await api.removeAvatar();
            setPhotoUri(null);
            await refresh();
          } catch (e) {
            Alert.alert('Photo not removed', errorMessage(e));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);

  const photoMenu = () => {
    const hasPhoto = !!(photoUri || person?.avatarUrl);
    Alert.alert('Profile photo', undefined, [
      ...(Platform.OS !== 'web' ? [{ text: 'Take a photo', onPress: () => void pickPhoto(true) }] : []),
      { text: 'Choose from gallery', onPress: () => void pickPhoto(false) },
      ...(hasPhoto ? [{ text: 'Remove photo', style: 'destructive' as const, onPress: removePhoto }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const nameCheck = cleanName(shownName);
  const nameChanged = name !== null && nameCheck.name !== (person?.name ?? '');
  const saveName = async () => {
    if (nameCheck.error) {
      Alert.alert('Name not saved', nameCheck.error);
      return;
    }
    setBusy('name');
    try {
      await api.setName(nameCheck.name);
      await refresh();
      setName(null);
    } catch (e) {
      Alert.alert('Name not saved', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const statusText = shownStatus.trim();
  const statusChanged = status !== null && statusText !== (person?.status?.text ?? '');
  const saveStatus = async (text = statusText) => {
    setBusy('status');
    try {
      if (text) await api.setStatus(text, statusUntil(clearAfter));
      else await api.clearStatus();
      await refresh();
      setStatus(null);
    } catch (e) {
      Alert.alert('Status not saved', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl}
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={[styles.page, layout.tablet && { width: layout.columnWidth, alignSelf: 'center' }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.photoBox}>
        <Pressable onPress={photoMenu} disabled={busy === 'photo'} accessibilityRole="button" accessibilityLabel="Change your profile photo">
          <Avatar name={shownName || '?'} url={photoUri ?? person?.avatarUrl} size={120} />
          <View style={styles.camBadge}>
            <Ionicons name={busy === 'photo' ? 'hourglass-outline' : 'camera'} size={18} color={colors.white} />
          </View>
        </Pressable>
        <Text style={styles.hint}>{busy === 'photo' ? 'Saving your photo…' : 'Tap to change your photo'}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Your name</Text>
        <TextInput
          value={shownName}
          onChangeText={setName}
          maxLength={NAME_MAX + 10}
          style={styles.input}
          autoCapitalize="words"
          accessibilityLabel="Your name"
          maxFontSizeMultiplier={CHROME_FONT_SCALE}
        />
        <Text style={styles.small}>This is how you appear in chats and on the website.</Text>
        {nameChanged ? <Button label="Save name" variant="primary" loading={busy === 'name'} onPress={() => void saveName()} /> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>About</Text>
        <TextInput
          value={shownStatus}
          onChangeText={setStatus}
          maxLength={STATUS_MAX}
          placeholder="e.g. At the Kochi store till 6 pm"
          placeholderTextColor={colors.muted}
          style={styles.input}
          accessibilityLabel="Your status"
          maxFontSizeMultiplier={CHROME_FONT_SCALE}
        />
        <View style={styles.chips}>
          {STATUS_SUGGESTIONS.map((s) => (
            <Pressable key={s} onPress={() => setStatus(s)} style={[styles.chip, shownStatus === s && styles.chipOn]} accessibilityRole="button">
              <Text style={[styles.chipText, shownStatus === s && styles.chipTextOn]}>{s}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[styles.label, { marginTop: spacing.sm }]}>Clear after</Text>
        <View style={styles.chips}>
          {CLEAR_AFTER.map((c) => (
            <Pressable
              key={c.value}
              onPress={() => {
                setClearAfter(c.value);
                if (status === null) setStatus(shownStatus);
              }}
              style={[styles.chip, clearAfter === c.value && styles.chipOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: clearAfter === c.value }}
            >
              <Text style={[styles.chipText, clearAfter === c.value && styles.chipTextOn]}>{c.label}</Text>
            </Pressable>
          ))}
        </View>
        {statusChanged || (status !== null && statusText) ? (
          <Button label={statusText ? 'Save status' : 'Clear status'} variant="primary" loading={busy === 'status'} onPress={() => void saveStatus()} />
        ) : person?.status?.text ? (
          <Button label="Clear status" variant="ghost" loading={busy === 'status'} onPress={() => void saveStatus('')} />
        ) : null}
      </View>

      <Text style={styles.small}>
        {"Your role and team are set by HR and can't be changed here. Notifications for each chat are under the chat's name → Notifications."}
      </Text>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  photoBox: { alignItems: 'center', gap: spacing.sm, paddingTop: spacing.sm },
  camBadge: {
    position: 'absolute', right: 2, bottom: 2, width: 38, height: 38, borderRadius: 19, backgroundColor: colors.green,
    alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg,
  },
  hint: { fontFamily: font.medium, fontSize: 13, color: colors.muted },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  label: { fontFamily: font.bold, fontSize: 13, color: colors.greenText },
  input: {
    fontFamily: font.regular, fontSize: 16, color: colors.ink, borderBottomWidth: 2, borderBottomColor: colors.green,
    paddingVertical: 8,
  },
  small: { fontFamily: font.regular, fontSize: 13, color: colors.muted, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.page },
  chipOn: { backgroundColor: colors.greenSoft },
  chipText: { fontFamily: font.medium, fontSize: 13, color: colors.ink2 },
  chipTextOn: { color: colors.greenText, fontFamily: font.bold },
});
