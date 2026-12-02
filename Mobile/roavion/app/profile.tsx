/**
 * Account → Edit profile: name and mobile number.
 *
 * Email is the login and cannot be changed here (the server ignores it). The
 * Save button is disabled while saving, so a double tap sends one request.
 */
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field, FormMessage } from '../src/account/AuthShell';
import { normaliseMobile, updateProfile } from '../src/api/profile';
import { useApp } from '../src/store';
import { colors, spacing, type } from '../src/theme';
import { EmptyState, PremiumButton, useToast } from '../src/ui';

export default function EditProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { customer, patchCustomer } = useApp();
  const [name, setName] = useState(customer?.name ?? '');
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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
      router.back();
    } catch (e) {
      setError((e as Error)?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }} keyboardShouldPersistTaps="handled">
        <Field label="Full name" icon="person-outline" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" maxLength={80} returnKeyType="next" />
        <Field label="Mobile number" icon="call-outline" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={16} placeholder="10-digit mobile" />
        <Text style={s.label}>Email</Text>
        <Text style={s.email} numberOfLines={1}>{customer.email}</Text>
        <Text style={s.hint}>Your email is your login, so it cannot be changed here. Contact support if you need to change it.</Text>
        <FormMessage text={error} tone="error" />
        <PremiumButton label={busy ? 'Saving…' : 'Save changes'} variant="green" onPress={save} disabled={busy} loading={busy} style={{ marginTop: spacing.lg }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  label: { ...type.small, color: colors.ink2, marginBottom: 6 },
  email: { ...type.body, color: colors.ink },
  hint: { ...type.caption, color: colors.muted, marginTop: spacing.xs, marginBottom: spacing.lg },
});
