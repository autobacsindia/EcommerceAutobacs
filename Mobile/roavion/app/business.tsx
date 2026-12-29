/**
 * Account → Business account: the website's AccountTypeCard / AccountTypePrompt.
 *
 *  - A business account sees its GST details and can correct them.
 *  - A personal account reaches this screen only from the one-time "business or
 *    personal?" question, to make the account a business one.
 *  - Business → personal is not offered: only our accounts team can do that
 *    (owner rule; the server refuses it too).
 *
 * The server validates every field again (GSTIN check digit included) and
 * decides the type; the screen updates only from the server's answer.
 */
import { useCallback, useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Field } from '../src/account/AuthShell';
import { FieldError, Panel, SignedIn } from '../src/account/AccountParts';
import {
  businessFormErrors, businessFormFrom, COMPANY_NAME_MAX, GST_STATE_BY_CODE, isBusiness, normalizeGstin, type BusinessForm,
} from '../src/account/accountTypeRules';
import { saveAccountType } from '../src/api/me';
import { goBack } from '../src/net/leave';
import { useApp } from '../src/store';
import type { Customer } from '../src/api/account';
import { WHATSAPP_URL } from '../src/support';
import { colors, spacing, type } from '../src/theme';
import { ErrorState, LoadingState, PremiumButton, haptic, useToast } from '../src/ui';
import { KeyboardPage } from '../src/ui/KeyboardPage';
import { Text } from '../src/ui/selectable';

export default function BusinessScreen() {
  return (
    <SignedIn next="/business" title="Sign in to manage your account type">
      {(c) => <BusinessBody customer={c} />}
    </SignedIn>
  );
}

function BusinessBody({ customer }: { customer: Customer }) {
  const { refreshCustomer } = useApp();
  // A sign-in answer does not carry the account type: ask "who am I?" once.
  const unknown = customer.accountType === undefined;
  const [checked, setChecked] = useState(false);
  const ask = useCallback(() => refreshCustomer().finally(() => setChecked(true)), [refreshCustomer]);
  useEffect(() => {
    if (unknown) void ask();
  }, [unknown, ask]);
  const retry = () => {
    setChecked(false);
    void ask();
  };

  if (customer.role !== 'customer') {
    return <View style={[s.page, { padding: spacing.lg }]}><Panel><Text style={s.body}>Team accounts do not have a business or personal type.</Text></Panel></View>;
  }
  if (unknown) {
    return (
      <View style={s.page}>
        {checked ? <ErrorState message="Could not load your account details. Please check your connection." onRetry={retry} /> : <LoadingState />}
      </View>
    );
  }
  // Keyed on what the server holds, so a saved change starts the form afresh.
  return <BusinessEditor key={`${customer.accountType}:${customer.company?.gstin ?? ''}`} customer={customer} />;
}

function BusinessEditor({ customer }: { customer: Customer }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { patchCustomer } = useApp();
  const business = isBusiness(customer.accountType);
  const [editing, setEditing] = useState(!business);
  const [form, setForm] = useState<BusinessForm>(businessFormFrom(customer.company));
  const [errors, setErrors] = useState<Partial<Record<keyof BusinessForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');

  const set = (k: keyof BusinessForm) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const save = async () => {
    if (busy) return;
    const e = businessFormErrors(form);
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setServerError('');
    try {
      const saved = await saveAccountType('business', form);
      patchCustomer(saved);
      haptic.success();
      toast.show({ message: business ? 'GST details saved' : 'This is now a business account', tone: 'success' });
      if (business) setEditing(false);
      else goBack(router);
    } catch (err) {
      haptic.error();
      setServerError((err as Error)?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const gstState = GST_STATE_BY_CODE[normalizeGstin(form.gstin).slice(0, 2)];

  return (
    <KeyboardPage style={s.page} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      {business && customer.company && !editing ? (
        <Panel>
          <Text style={s.overline}>ACCOUNT TYPE</Text>
          <Text style={s.h2}>Business account</Text>
          <Text style={s.body}>
            {customer.company.legalName}{customer.company.tradeName ? ` (${customer.company.tradeName})` : ''}
          </Text>
          <Text style={s.body}>GSTIN {customer.company.gstin}</Text>
          <Text style={s.note}>
            Business accounts pay the regular website price and get a GST invoice. To change to a personal account, please contact us.
          </Text>
          <PremiumButton label="Edit GST details" variant="outline" size="sm" onPress={() => setEditing(true)} style={{ marginTop: spacing.md, alignSelf: 'flex-start' }} />
          <PremiumButton label="WhatsApp our accounts team" variant="outline" size="sm" icon="logo-whatsapp" onPress={() => Linking.openURL(WHATSAPP_URL).catch(() => {})} style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }} />
        </Panel>
      ) : (
        <>
          <Text style={s.h2}>{business ? 'Edit GST details' : 'Make this a business account'}</Text>
          <Text style={s.lead}>
            {business
              ? 'Correct your company name or GSTIN. Your invoices use these details.'
              : 'Buying for a GST-registered business? Business accounts pay regular prices and get a GST invoice; offers and coupons are for personal customers. Only our accounts team can change a business account back to personal.'}
          </Text>
          <Field label="Company name (as registered for GST)" icon="business-outline" value={form.legalName} onChangeText={set('legalName')} maxLength={COMPANY_NAME_MAX} autoCapitalize="words" />
          <FieldError text={errors.legalName} />
          <Field label="Trade name (optional)" icon="storefront-outline" value={form.tradeName} onChangeText={set('tradeName')} maxLength={COMPANY_NAME_MAX} autoCapitalize="words" />
          <FieldError text={errors.tradeName} />
          <Field label="GSTIN" icon="document-text-outline" value={form.gstin} onChangeText={set('gstin')} autoCapitalize="characters" autoCorrect={false} maxLength={20} placeholder="e.g. 32AAPFU0939F1ZV" />
          <FieldError text={errors.gstin} />
          {gstState && !errors.gstin ? <Text style={s.note}>Registered in {gstState}</Text> : null}
          {serverError ? <Text style={s.error} accessibilityLiveRegion="polite">{serverError}</Text> : null}
          <PremiumButton label={busy ? 'Saving…' : 'Save'} variant="green" onPress={save} loading={busy} disabled={busy} style={{ marginTop: spacing.lg }} full />
          {business ? (
            <PremiumButton label="Cancel" variant="outline" onPress={() => { setEditing(false); setForm(businessFormFrom(customer.company)); setErrors({}); setServerError(''); }} style={{ marginTop: spacing.sm }} full />
          ) : null}
        </>
      )}
    </KeyboardPage>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  overline: { ...type.overline, color: colors.muted },
  h2: { ...type.h2, color: colors.ink, marginTop: spacing.xs, marginBottom: spacing.sm },
  lead: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  body: { ...type.body, color: colors.ink2 },
  note: { ...type.small, color: colors.muted, marginTop: spacing.sm },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
});
