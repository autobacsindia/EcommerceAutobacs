/**
 * Account → Edit profile: profile photo, name and mobile number.
 *
 * The photo goes to POST /profile/avatar (the website's PhotoEditor): the phone
 * crops it square and shrinks it to a small JPEG first; the account shows the new photo
 * only after the server stored it.
 *
 * Email is the login and cannot be changed here (the server ignores it). The
 * Save button is disabled while saving, so a double tap sends one request.
 */
import { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View, type TextInputInstance } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field, FormMessage } from '../src/account/AuthShell';
import { normaliseMobile, updateProfile } from '../src/api/profile';
import { goBack } from '../src/net/leave';
import { useApp } from '../src/store';
import { removeAvatar, uploadAvatar } from '../src/api/me';
import { prepareAvatar } from '../src/account/avatarImage';
import { alpha, colors, font, fs, palette, spacing, type } from '../src/theme';
import { EmptyState, ListSkeleton, PremiumButton, useToast } from '../src/ui';
import { KeyboardPage } from '../src/ui/KeyboardPage';
import { Text } from '../src/ui/selectable';

export default function EditProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { customer, patchCustomer } = useApp();
  const phoneInput = useRef<TextInputInstance>(null);
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

  // Opened from a link before the session was restored: fill the form when it is,
  // unless the customer has already typed.
  const filled = useRef(!!customer);
  useEffect(() => {
    if (!customer || filled.current) return;
    filled.current = true;
    setName((v) => v || customer.name);
    setPhone((v) => v || customer.phone || '');
  }, [customer]);

  if (customer === undefined) return <View style={s.screen}><ListSkeleton rows={3} /></View>;
  if (!customer) {
    return (
      <EmptyState
        icon="person-outline"
        title="Sign in to edit your profile"
        action={{ label: 'Sign in', onPress: () => router.replace('/login?next=/profile') }}
      />
    );
  }

  const save = async () => {
    if (busy) return;
    setError('');
    if (!name.trim()) return setError('Please enter your name.');
    if (phone.trim() && !normaliseMobile(phone)) return setError('Enter a valid 10-digit mobile number.');
    setBusy(true);
    try {
      const saved = await updateProfile({ name, phone });
      patchCustomer(saved);
      toast.show({ message: 'Profile saved', tone: 'success' });
      goBack(router);
    } catch (e) {
      setError((e as Error)?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const pickPhoto = async (from: 'library' | 'camera') => {
    if (photoBusy) return;
    try {
      // The phone's own photo picker needs no permission: it hands over only the
      // photo that was chosen. Only the camera has to be allowed.
      if (from === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert('Profile photo', 'Allow camera access in Settings to take a photo.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
      const res = from === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      const asset = res.canceled ? null : res.assets?.[0];
      if (!asset) return;
      setPhotoBusy(true);
      const url = await uploadAvatar(await prepareAvatar(asset));
      patchCustomer({ avatar: url });
      toast.show({ message: 'Profile photo updated', tone: 'success' });
    } catch (e) {
      toast.show({ message: (e as Error)?.message || 'Could not update your photo. Please try again.', tone: 'error' });
    } finally {
      setPhotoBusy(false);
    }
  };

  const dropPhoto = () =>
    Alert.alert('Remove photo?', 'Your initial will show instead.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setPhotoBusy(true);
          try {
            await removeAvatar();
            patchCustomer({ avatar: '' });
            toast.show({ message: 'Profile photo removed' });
          } catch (e) {
            toast.show({ message: (e as Error)?.message || 'Could not remove your photo. Please try again.', tone: 'error' });
          } finally {
            setPhotoBusy(false);
          }
        },
      },
    ]);

  const changePhoto = () =>
    Alert.alert('Profile photo', undefined, [
      { text: 'Choose from photos', onPress: () => void pickPhoto('library') },
      { text: 'Take a photo', onPress: () => void pickPhoto('camera') },
      ...(customer.avatar ? [{ text: 'Remove photo', style: 'destructive' as const, onPress: dropPhoto }] : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);

  const initial = customer.name?.trim().slice(0, 1).toUpperCase() || 'A';

  return (
    <KeyboardPage style={s.screen} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      <View style={s.photoWrap}>
        <View style={s.photo}>
          {customer.avatar ? (
            <Image source={{ uri: customer.avatar }} style={s.photoImg} contentFit="cover" accessibilityLabel="Your profile photo" />
          ) : (
            <Text style={s.initial}>{initial}</Text>
          )}
          {photoBusy ? <View style={s.photoBusy}><Ionicons name="cloud-upload-outline" size={22} color={colors.white} /></View> : null}
        </View>
        <PremiumButton
          label={photoBusy ? 'Saving photo…' : customer.avatar ? 'Change photo' : 'Add a photo'}
          variant="outline"
          size="sm"
          icon="camera-outline"
          onPress={changePhoto}
          disabled={photoBusy}
          loading={photoBusy}
        />
      </View>
      <Field label="Full name" icon="person-outline" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={80} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => phoneInput.current?.focus()} />
      <Field ref={phoneInput} label="Mobile number" icon="call-outline" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={16} placeholder="10-digit mobile" />
      <Text style={s.label}>Email</Text>
      <Text style={s.email} numberOfLines={1}>{customer.email}</Text>
      <Text style={s.hint}>Your email is your login, so it cannot be changed here. Contact support if you need to change it.</Text>
      <FormMessage text={error} tone="error" />
      <PremiumButton label={busy ? 'Saving…' : 'Save changes'} variant="green" onPress={save} disabled={busy} loading={busy} style={{ marginTop: spacing.lg }} />
    </KeyboardPage>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  photoWrap: { alignItems: 'center', gap: spacing.md, marginBottom: spacing.xl },
  photo: { width: 96, height: 96, borderRadius: 48, backgroundColor: colors.green, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  photoImg: { width: 96, height: 96 },
  photoBusy: { ...StyleSheet.absoluteFill, backgroundColor: alpha(palette.black, 0.35), alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: font.extrabold, fontSize: fs(36), color: colors.white },
  label: { ...type.small, color: colors.ink2, marginBottom: 6 },
  email: { ...type.body, color: colors.ink },
  hint: { ...type.caption, color: colors.muted, marginTop: spacing.xs, marginBottom: spacing.lg },
});
