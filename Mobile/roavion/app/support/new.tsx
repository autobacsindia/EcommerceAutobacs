/**
 * Help & support → Send us a message: the website's contact form
 * (POST /support/tickets). Signed in, the server links the request to the
 * account and takes the name and email from it; signed out, both are asked.
 * The button is disabled while sending, so a double tap opens one request, and
 * "sent" is shown only after the server answered with the request's reference.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field } from '../../src/account/AuthShell';
import { FieldError, Panel } from '../../src/account/AccountParts';
import { contactProblems, MESSAGE_MAX, SUBJECT_MAX, type ContactForm } from '../../src/account/formRules';
import { SUPPORT_HOURS_LABEL } from '../../src/account/supportRules';
import { openTicket } from '../../src/api/support';
import { goBack } from '../../src/net/leave';
import { useApp } from '../../src/store';
import { colors, font, fs, radius, spacing, type } from '../../src/theme';
import { PremiumButton, haptic } from '../../src/ui';
import { KeyboardPage } from '../../src/ui/KeyboardPage';
import { Text } from '../../src/ui/selectable';

export default function NewMessageScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { customer } = useApp();
  const params = useLocalSearchParams<{ subject?: string; orderId?: string }>();
  const [form, setForm] = useState<ContactForm>({ subject: String(params.subject ?? ''), message: '', name: '', email: '' });
  const [problems, setProblems] = useState<Partial<Record<keyof ContactForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<{ reference: string; message: string } | null>(null);
  const signedIn = !!customer;

  const set = (k: keyof ContactForm) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (problems[k]) setProblems((p) => ({ ...p, [k]: undefined }));
  };

  const send = async () => {
    if (busy) return;
    setError('');
    const p = contactProblems(form, signedIn);
    setProblems(p);
    if (Object.keys(p).length) return;
    setBusy(true);
    try {
      // Signed in: name and email come from the account on the server.
      const body: ContactForm = signedIn ? { subject: form.subject, message: form.message } : form;
      const res = await openTicket(body, params.orderId ? String(params.orderId) : null);
      haptic.success();
      setSent(res);
      qc.invalidateQueries({ queryKey: ['support-tickets'] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Your message did not go through. Please try again, or WhatsApp us.');
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <View style={[s.page, { padding: spacing.lg }]}>
        <Panel>
          <Text style={s.doneTitle}>Message sent</Text>
          <Text style={s.body}>{sent.message}</Text>
          <Text style={[s.body, { marginTop: spacing.sm }]}>We reply by email {SUPPORT_HOURS_LABEL}.</Text>
          {signedIn ? (
            <PremiumButton
              label="Open this request"
              variant="green"
              style={{ marginTop: spacing.lg }}
              onPress={() => router.replace({ pathname: '/support/[reference]', params: { reference: sent.reference } })}
              full
            />
          ) : null}
          <PremiumButton label="Done" variant="outline" style={{ marginTop: spacing.sm }} onPress={() => goBack(router)} full />
        </Panel>
      </View>
    );
  }

  return (
    <KeyboardPage style={s.page} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      <Text style={s.lead}>Tell us what you need and our team will reply by email.</Text>
      {signedIn ? (
        <Text style={s.from}>From {customer.name || customer.email} · {customer.email}</Text>
      ) : (
        <>
          <Field label="Your name" icon="person-outline" value={form.name} onChangeText={set('name')} autoCapitalize="words" autoComplete="name" maxLength={80} />
          <FieldError text={problems.name} />
          <Field label="Email" icon="mail-outline" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={200} />
          <FieldError text={problems.email} />
        </>
      )}
      <Field label="Subject (optional)" icon="pricetag-outline" value={form.subject} onChangeText={set('subject')} maxLength={SUBJECT_MAX} placeholder="e.g. Question about my order" />
      <FieldError text={problems.subject} />
      <Text style={s.label}>Message</Text>
      <TextInput
        value={form.message}
        onChangeText={set('message')}
        style={s.input}
        multiline
        textAlignVertical="top"
        maxLength={MESSAGE_MAX}
        placeholder="How can we help?"
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        accessibilityLabel="Message"
      />
      {problems.message ? <Text style={s.error}>{problems.message}</Text> : null}
      {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <PremiumButton label={busy ? 'Sending…' : 'Send message'} variant="green" onPress={send} loading={busy} disabled={busy} style={{ marginTop: spacing.lg }} full />
    </KeyboardPage>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  lead: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  from: { ...type.small, color: colors.ink2, marginBottom: spacing.lg },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  input: {
    minHeight: 140, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
  doneTitle: { ...type.h2, color: colors.ink, marginBottom: spacing.sm },
  body: { ...type.body, color: colors.ink2 },
});
