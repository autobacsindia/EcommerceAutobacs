/**
 * Book a consultation — the website's /consultation form (POST /consultation).
 * A specialist calls back with a plan for the customer's car. Pre-filled from
 * the account and the saved car; nothing is sent until the customer taps Send,
 * and "booked" is shown only after the server accepted it.
 */
import { useState } from 'react';
import { Linking, StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Field } from '../src/account/AuthShell';
import { FieldError, Panel } from '../src/account/AccountParts';
import { consultationProblems, type ConsultationForm } from '../src/account/formRules';
import { bookConsultation } from '../src/api/support';
import { goBack } from '../src/net/leave';
import { useApp } from '../src/store';
import { WHATSAPP_URL } from '../src/support';
import { colors, font, fs, radius, spacing, type } from '../src/theme';
import { PremiumButton, haptic } from '../src/ui';
import { KeyboardPage } from '../src/ui/KeyboardPage';
import { Text } from '../src/ui/selectable';

const POINTS = [
  'A specialist looks at your car, your driving and your budget',
  'Honest advice on what fits, with no obligation to buy',
  'In person at our store or over a call — whichever suits you',
];

export default function ConsultationScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { customer, garage } = useApp();
  const { product } = useLocalSearchParams<{ product?: string }>();
  const [form, setForm] = useState<ConsultationForm>({
    name: customer?.name ?? '',
    whatsapp: customer?.phone ?? '',
    email: customer?.email ?? '',
    city: '',
    makeModel: garage ? `${garage.make}${garage.model ? ` ${garage.model}` : ''}` : '',
    notes: product ? `Enquiry about: ${product}` : '',
  });
  const [problems, setProblems] = useState<Partial<Record<keyof ConsultationForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const set = (k: keyof ConsultationForm) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (problems[k]) setProblems((p) => ({ ...p, [k]: undefined }));
  };

  const send = async () => {
    if (busy) return;
    setError('');
    const p = consultationProblems(form);
    setProblems(p);
    if (Object.keys(p).length) return;
    setBusy(true);
    try {
      await bookConsultation(form);
      haptic.success();
      setDone(true);
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Something went wrong. Please try again, or message us on WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <View style={[s.page, { padding: spacing.lg }]}>
        <Panel>
          <Ionicons name="checkmark-circle" size={36} color={colors.green} />
          <Text style={s.doneTitle}>Request received</Text>
          <Text style={s.body}>Thank you. A specialist will contact you on WhatsApp shortly to plan your consultation.</Text>
          <PremiumButton label="Done" variant="green" style={{ marginTop: spacing.lg }} onPress={() => goBack(router)} full />
        </Panel>
      </View>
    );
  }

  return (
    <KeyboardPage style={s.page} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      <Text style={s.title}>Build it right.</Text>
      <Text style={s.lead}>Tell us about your car and what you want from it. A specialist will come back with a plan.</Text>
      <View style={{ gap: 6, marginBottom: spacing.xl }}>
        {POINTS.map((p) => (
          <View key={p} style={s.point}>
            <Ionicons name="checkmark" size={16} color={colors.green} />
            <Text style={s.pointText}>{p}</Text>
          </View>
        ))}
      </View>

      <Field label="Full name *" icon="person-outline" value={form.name} onChangeText={set('name')} autoCapitalize="words" autoComplete="name" maxLength={80} />
      <FieldError text={problems.name} />
      <Field label="WhatsApp number *" icon="logo-whatsapp" value={form.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" autoComplete="tel" maxLength={16} placeholder="10-digit mobile" />
      <FieldError text={problems.whatsapp} />
      <Field label="Email *" icon="mail-outline" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={200} />
      <FieldError text={problems.email} />
      <Field label="City *" icon="location-outline" value={form.city} onChangeText={set('city')} autoCapitalize="words" maxLength={80} />
      <FieldError text={problems.city} />
      <Field label="Car (make and model) *" icon="car-sport-outline" value={form.makeModel} onChangeText={set('makeModel')} maxLength={120} placeholder="e.g. Hyundai Creta" />
      <FieldError text={problems.makeModel} />
      <Text style={s.label}>What are you looking for?</Text>
      <TextInput
        value={form.notes}
        onChangeText={set('notes')}
        style={s.input}
        multiline
        textAlignVertical="top"
        maxLength={2000}
        placeholder="e.g. Better headlights and a reversing camera"
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        accessibilityLabel="What are you looking for?"
      />
      {problems.notes ? <Text style={s.error}>{problems.notes}</Text> : null}
      {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <PremiumButton label={busy ? 'Sending…' : 'Book my consultation'} variant="green" onPress={send} loading={busy} disabled={busy} style={{ marginTop: spacing.lg }} full />
      <PremiumButton label="Or WhatsApp us" variant="outline" icon="logo-whatsapp" onPress={() => Linking.openURL(WHATSAPP_URL).catch(() => {})} style={{ marginTop: spacing.sm }} full />
    </KeyboardPage>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  title: { ...type.h1, color: colors.ink },
  lead: { ...type.body, color: colors.muted, marginTop: spacing.xs, marginBottom: spacing.md },
  point: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  pointText: { ...type.small, color: colors.ink2, flex: 1 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  input: {
    minHeight: 110, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
  doneTitle: { ...type.h2, color: colors.ink, marginTop: spacing.sm, marginBottom: spacing.sm },
  body: { ...type.body, color: colors.ink2 },
});
