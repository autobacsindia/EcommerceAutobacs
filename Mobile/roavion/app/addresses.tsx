/**
 * Account → My addresses: the same saved address book the website uses.
 *
 * The server replaces the whole list on every save (it has no per-address id),
 * so add / edit / delete / make-default each send the full list. The rules
 * (house name, street detail, 6-digit PIN, 10-digit mobile) are checked here for
 * instant feedback and again by the server, whose sentence is shown if it
 * refuses. Saving is single-flight: the button is disabled until it answers.
 */
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { Field, FormMessage } from '../src/account/AuthShell';
import { addressProblem, fetchAddresses, MAX_ADDRESSES, saveAddresses, type SavedAddress } from '../src/api/profile';
import { ADDRESS_FIELD_TEXT, ADDRESS_LIMITS, streetLines } from '../src/deliveryAddress';
import { useApp } from '../src/store';
import { colors, elevation, font, radius, spacing, type } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, PressScale, useToast } from '../src/ui';

const BLANK: SavedAddress = { fullName: '', phone: '', houseNumber: '', addressLine1: '', landmark: '', city: '', state: '', postalCode: '' };

type FieldKey = Exclude<keyof SavedAddress, 'isDefault'>;

const FORM: { key: FieldKey; label: string; placeholder?: string; max: number }[] = [
  { key: 'fullName', label: 'Full name', max: 80 },
  { key: 'phone', label: 'Mobile number', placeholder: '10-digit mobile', max: 16 },
  { key: 'houseNumber', label: ADDRESS_FIELD_TEXT.houseNumber.label, placeholder: ADDRESS_FIELD_TEXT.houseNumber.placeholder, max: ADDRESS_LIMITS.houseNumber },
  { key: 'addressLine1', label: ADDRESS_FIELD_TEXT.addressLine1.label, placeholder: ADDRESS_FIELD_TEXT.addressLine1.placeholder, max: ADDRESS_LIMITS.street },
  { key: 'landmark', label: ADDRESS_FIELD_TEXT.landmark.label, placeholder: ADDRESS_FIELD_TEXT.landmark.placeholder, max: ADDRESS_LIMITS.landmark },
  { key: 'city', label: 'City', max: 100 },
  { key: 'state', label: 'State', placeholder: 'e.g. Kerala', max: 100 },
  { key: 'postalCode', label: 'PIN code', placeholder: '6-digit PIN', max: 6 },
];

export default function AddressesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const qc = useQueryClient();
  const { customer } = useApp();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<SavedAddress>(BLANK);
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['addresses'], queryFn: ({ signal }) => fetchAddresses(signal), enabled: !!customer });
  const list = q.data ?? [];

  const save = useMutation({
    mutationFn: saveAddresses,
    onSuccess: (next) => {
      qc.setQueryData(['addresses'], next);
      setEditing(null);
      setError('');
      toast.show({ message: 'Addresses saved', tone: 'success' });
    },
    onError: (e) => {
      const msg = (e as Error)?.message || 'Could not save. Please try again.';
      if (editing !== null) setError(msg);
      else toast.show({ message: msg, tone: 'error' });
    },
  });

  if (!customer) {
    return (
      <EmptyState
        icon="location-outline"
        title="Sign in to manage addresses"
        action={{ label: 'Sign in', onPress: () => router.replace('/login?next=/addresses') }}
      />
    );
  }
  if (q.isPending) return <View style={s.screen}><ListSkeleton /></View>;
  if (q.isError) return <View style={s.screen}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;

  const startEdit = (i: number | 'new') => {
    setError('');
    setDraft(i === 'new' ? { ...BLANK } : { ...BLANK, ...list[i] });
    setEditing(i);
  };

  const submit = () => {
    if (save.isPending) return;
    const problem = addressProblem(draft);
    if (problem) return setError(problem);
    const next = editing === 'new'
      ? [...list, { ...draft, isDefault: list.length === 0 }]
      : list.map((a, i) => (i === editing ? { ...draft, isDefault: a.isDefault } : a));
    save.mutate(next);
  };

  const remove = (i: number) =>
    Alert.alert('Delete this address?', streetLines(list[i]).join(', '), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => save.mutate(list.filter((_, j) => j !== i)) },
    ]);

  const makeDefault = (i: number) => save.mutate(list.map((a, j) => ({ ...a, isDefault: j === i })));

  if (editing !== null) {
    return (
      <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
        <Stack.Screen options={{ title: editing === 'new' ? 'New address' : 'Edit address' }} />
        <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }} keyboardShouldPersistTaps="handled">
          {FORM.map((f) => (
            <Field
              key={f.key}
              label={f.label}
              placeholder={f.placeholder}
              value={draft[f.key] ?? ''}
              onChangeText={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
              maxLength={f.max}
              keyboardType={f.key === 'phone' ? 'phone-pad' : f.key === 'postalCode' ? 'number-pad' : 'default'}
              autoCapitalize={f.key === 'postalCode' || f.key === 'phone' ? 'none' : 'words'}
            />
          ))}
          <FormMessage text={error} tone="error" />
          <View style={s.formButtons}>
            <PremiumButton label="Cancel" variant="outline" onPress={() => setEditing(null)} disabled={save.isPending} style={{ flex: 1 }} />
            <PremiumButton label="Save" variant="green" onPress={submit} loading={save.isPending} disabled={save.isPending} style={{ flex: 1 }} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, gap: spacing.md }}>
      {list.length === 0 && (
        <EmptyState icon="location-outline" title="No saved addresses" body="Save your home or office address to check out faster on the website." />
      )}
      {list.map((a, i) => (
        <View key={`${a.postalCode}-${i}`} style={s.card}>
          <View style={s.cardTop}>
            <Text style={s.name} numberOfLines={1}>{a.fullName}</Text>
            {a.isDefault && <Text style={s.defaultPill}>Default</Text>}
          </View>
          {streetLines(a).map((line) => (
            <Text key={line} style={s.line}>{line}</Text>
          ))}
          <Text style={s.line}>{a.city}, {a.state} {a.postalCode}</Text>
          <Text style={s.line}>{a.phone}</Text>
          <View style={s.actions}>
            <PressScale onPress={() => startEdit(i)} disabled={save.isPending} style={s.action} accessibilityLabel={`Edit address of ${a.fullName}`}>
              <Ionicons name="create-outline" size={16} color={colors.green} />
              <Text style={s.actionText}>Edit</Text>
            </PressScale>
            {!a.isDefault && (
              <PressScale onPress={() => makeDefault(i)} disabled={save.isPending} style={s.action} accessibilityLabel="Make this the default address">
                <Ionicons name="star-outline" size={16} color={colors.green} />
                <Text style={s.actionText}>Make default</Text>
              </PressScale>
            )}
            <PressScale onPress={() => remove(i)} disabled={save.isPending} style={s.action} accessibilityLabel={`Delete address of ${a.fullName}`}>
              <Ionicons name="trash-outline" size={16} color={colors.red} />
              <Text style={[s.actionText, { color: colors.red }]}>Delete</Text>
            </PressScale>
          </View>
        </View>
      ))}
      {list.length < MAX_ADDRESSES ? (
        <PremiumButton label="Add a new address" icon="add" variant="green" onPress={() => startEdit('new')} disabled={save.isPending} />
      ) : (
        <Text style={s.limit}>You can save up to {MAX_ADDRESSES} addresses. Delete one to add another.</Text>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.white, borderRadius: radius.lg, padding: spacing.lg, ...elevation.e1 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 4 },
  name: { flex: 1, fontFamily: font.bold, fontSize: 15, color: colors.ink },
  defaultPill: {
    fontFamily: font.semibold, fontSize: 11, color: colors.green, backgroundColor: colors.greenSoft,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, overflow: 'hidden',
  },
  line: { ...type.small, color: colors.ink2, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, marginTop: spacing.md },
  action: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  actionText: { fontFamily: font.semibold, fontSize: 13, color: colors.green },
  formButtons: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  limit: { ...type.small, color: colors.muted, textAlign: 'center' },
});
