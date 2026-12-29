/**
 * Create an account. Only what the shop genuinely needs — name, email,
 * password, and a phone number for delivery updates.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { colors, font, spacing, type, fs } from '../src/theme';
import { PremiumButton, PressScale } from '../src/ui';
import { AuthShell, Field, FormMessage } from '../src/account/AuthShell';
import { finishTo } from '../src/net/leave';
import { BuyerTypeFields } from '../src/account/BuyerTypeFields';
import {
  EMPTY_BUSINESS_FORM, businessFormErrors, toAccountTypePayload, type AccountChoice, type BusinessForm,
} from '../src/account/accountTypeRules';
import { useApp } from '../src/store';
import { GoogleButton } from '../src/auth/GoogleButton';
import { Text } from '../src/ui/selectable';

export default function RegisterScreen() {
  const router = useRouter();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { signUp, refreshCustomer } = useApp();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  /** No default, as on the website: the customer picks. */
  const [choice, setChoice] = useState<AccountChoice | null>(null);
  const [company, setCompany] = useState<BusinessForm>(EMPTY_BUSINESS_FORM);
  const [typeErrors, setTypeErrors] = useState<Partial<Record<keyof BusinessForm | 'choice', string>>>({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!name.trim()) return setError('Please enter your name.');
    if (!email.trim()) return setError('Please enter your email.');
    if (password.length < 8) return setError('Use a password of at least 8 characters.');
    if (!choice) {
      setTypeErrors({ choice: 'Choose Personal or Business' });
      return setError('Choose Personal or Business');
    }
    const wrong = choice === 'business' ? businessFormErrors(company) : {};
    setTypeErrors(wrong);
    if (Object.keys(wrong).length) return setError('Please check your company details.');
    if (busy) return;
    setBusy(true);
    try {
      await signUp(name, email, password, phone || undefined, toAccountTypePayload(choice, company));
      // The sign-up answer does not carry the account type: read it, so a business sees its own prices.
      if (choice === 'business') await refreshCustomer();
      // Back to what they were doing (Buy now → checkout), else Home.
      finishTo(router, next || '/(tabs)');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Create your account" subtitle="It takes a minute, and your cart comes with you.">
      <Field label="Full name" icon="person-outline" value={name} onChangeText={setName} placeholder="e.g. Rahul Sharma"
        autoCapitalize="words" autoComplete="name" accessibilityLabel="Full name" />

      <Field label="Email" icon="mail-outline" value={email} onChangeText={setEmail} placeholder="you@example.com"
        keyboardType="email-address" autoCapitalize="none" autoComplete="email" accessibilityLabel="Email" />

      <Field label="Mobile number (optional)" icon="call-outline" value={phone} onChangeText={setPhone} placeholder="10-digit mobile number"
        keyboardType="phone-pad" maxLength={16} autoComplete="tel" textContentType="telephoneNumber" accessibilityLabel="Mobile number" />

      <Field label="Password" icon="lock-closed-outline" value={password} onChangeText={setPassword}
        placeholder="At least 8 characters" secureTextEntry={!show} secureToggle={{ shown: show, onToggle: () => setShow((v) => !v) }}
        autoCapitalize="none" autoComplete="new-password" accessibilityLabel="Password" />

      <BuyerTypeFields
        choice={choice}
        onChoice={(c) => { setChoice(c); setTypeErrors({}); setError(''); }}
        form={company}
        onForm={(f) => { setCompany(f); setTypeErrors({}); }}
        errors={typeErrors}
      />

      <FormMessage text={error} tone="error" />

      <PremiumButton label="Create account" variant="green" onPress={submit} loading={busy} iconRight="arrow-forward" full style={{ marginTop: spacing.sm }} />
      <GoogleButton
        onDone={() => finishTo(router, next || '/(tabs)')}
        onError={setError}
      />

      <Text style={s.legal}>By continuing you agree to our Terms and Privacy Policy.</Text>

      <View style={s.footer}>
        <Text style={s.footText}>Already have an account?</Text>
        <PressScale
          onPress={() => router.replace(next ? { pathname: '/login', params: { next } } : '/login')}
          hitSlop={10}
          accessibilityLabel="Sign in"
        >
          <Text style={s.linkText}>Sign in</Text>
        </PressScale>
      </View>
    </AuthShell>
  );
}

const s = StyleSheet.create({
  legal: { ...type.tiny, color: colors.muted, textAlign: 'center', marginTop: spacing.md },
  linkText: { fontFamily: font.semibold, fontSize: fs(14), color: colors.green },
  footer: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xxl },
  footText: { ...type.small, color: colors.muted },
});
