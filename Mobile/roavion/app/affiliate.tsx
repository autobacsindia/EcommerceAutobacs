/**
 * Account → Affiliate programme — the website's /account/affiliate (status, link,
 * earnings) and /affiliates (apply) pages in one screen.
 *
 *  - Not an affiliate yet: the application form (same fields and checks as the
 *    website and the server's validator).
 *  - Applied: "under review" / "paused" / "not approved", as the website says.
 *  - Active: the share link and code, and what has been earned so far.
 *
 * Every amount comes from the server (in paise). "Request payout" only tells our
 * team, who make the transfer (src/account/AffiliateLedger.tsx).
 */
import { useMemo, useState, type ComponentProps } from 'react';
import { Linking, RefreshControl, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchMyAffiliate, applyAsAffiliate } from '../src/api/affiliates';
import { PayoutPanel, ReferredOrders } from '../src/account/AffiliateLedger';
import { affiliateLink, affiliateStatusCopy, rupeesFromPaise, type AffiliateView } from '../src/account/affiliateRules';
import { affiliateProblems, EMPTY_AFFILIATE_FORM, stateNames, type AffiliateForm } from '../src/account/formRules';
import { GST_STATE_BY_CODE } from '../src/account/accountTypeRules';
import { Field } from '../src/account/AuthShell';
import { FieldError, GroupTitle, Panel, Pill, SignedIn } from '../src/account/AccountParts';
import { SITE } from '../src/support';
import type { Customer } from '../src/api/account';
import { colors, font, fs, inr, radius, spacing, type } from '../src/theme';
import { ErrorState, ListSkeleton, PremiumButton, PressScale, Sheet, haptic } from '../src/ui';
import { KeyboardPage } from '../src/ui/KeyboardPage';
import { Pressable, Text } from '../src/ui/selectable';

const STATES = stateNames(GST_STATE_BY_CODE);

export default function AffiliateScreen() {
  return (
    <SignedIn next="/affiliate" title="Sign in to see the affiliate programme">
      {(c) => <AffiliateBody customer={c} />}
    </SignedIn>
  );
}

function AffiliateBody({ customer }: { customer: Customer }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['affiliate-me'], queryFn: ({ signal }) => fetchMyAffiliate(signal) });
  if (q.isPending) return <View style={s.page}><ListSkeleton /></View>;
  if (q.isError) return <View style={s.page}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;
  const view = q.data;
  if (!view.affiliate) {
    if (view.needsEmailVerification) {
      return (
        <View style={[s.page, { padding: spacing.lg }]}>
          <Panel>
            <Text style={s.h2}>Verify your email first</Text>
            <Text style={s.body}>
              We have an application from {customer.email}. Verify this email address (see the banner on your Account page) and your affiliate details will appear here.
            </Text>
          </Panel>
        </View>
      );
    }
    return <ApplyForm customer={customer} />;
  }
  return <Dashboard view={view} refreshing={q.isRefetching} onRefresh={() => void qc.invalidateQueries({ queryKey: ['affiliate-me'] })} />;
}

function Dashboard({ view, refreshing, onRefresh }: { view: AffiliateView; refreshing: boolean; onRefresh: () => void }) {
  const insets = useSafeAreaInsets();
  const a = view.affiliate!;
  const link = affiliateLink(SITE, a.code);
  const e = view.earnings;

  if (a.status !== 'active') {
    const copy = affiliateStatusCopy(a.status);
    return (
      <ScrollView style={s.page} contentContainerStyle={{ padding: spacing.lg }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.green} />}>
        <Panel>
          <Text style={s.overline}>AFFILIATE PROGRAMME</Text>
          <Text style={s.h2}>{copy.title}</Text>
          <Text style={s.body}>{copy.body}</Text>
        </Panel>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={s.page}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.green} />}
    >
      <Panel>
        <View style={s.rowBetween}>
          <Text style={s.overline}>YOUR LINK</Text>
          <Pill text="Active" tone="green" />
        </View>
        <Text style={s.link} selectable>{link}</Text>
        {a.code ? <Text style={s.small}>Your code: <Text style={s.code}>{a.code}</Text>{a.discountPercent > 0 ? ` · gives your buyers ${a.discountPercent}% off` : ''}</Text> : null}
        {a.commissionPercent != null && (
          <Text style={s.small}>
            {a.repeatCommissionPercent != null && a.repeatCommissionPercent !== a.commissionPercent
              ? `You earn ${a.commissionPercent}% on orders from customers who are new to us, and ${a.repeatCommissionPercent > 0 ? `${a.repeatCommissionPercent}%` : 'nothing'} when they have bought from us before.`
              : `You earn ${a.commissionPercent}% on referred orders.`}
          </Text>
        )}
        <PremiumButton
          label="Share my link"
          variant="green"
          icon="share-social-outline"
          style={{ marginTop: spacing.md }}
          onPress={() => Share.share({ message: link }).catch(() => {})}
          disabled={!link}
          full
        />
      </Panel>

      <GroupTitle>EARNINGS</GroupTitle>
      <View style={s.tiles}>
        <Tile label="Pending" value={inr(rupeesFromPaise(e.pendingPaise))} hint="Confirmed after delivery and the return window" />
        <Tile label="Ready to pay" value={inr(rupeesFromPaise(e.approvedPaise))} hint="In your next payout" />
        <Tile label="Paid" value={inr(rupeesFromPaise(e.paidPaise))} hint="Sent to your bank" />
      </View>
      <PayoutPanel view={view} />
      <ReferredOrders />
    </ScrollView>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <View style={s.tile}>
      <View style={s.tileWords}>
        <Text style={s.tileLabel}>{label}</Text>
        <Text style={s.tileHint}>{hint}</Text>
      </View>
      <Text style={s.tileValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

function ApplyForm({ customer }: { customer: Customer }) {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [form, setForm] = useState<AffiliateForm>({
    ...EMPTY_AFFILIATE_FORM,
    name: customer.name,
    email: customer.email,
    phone: customer.phone ?? '',
    accountHolderName: customer.name,
  });
  const [problems, setProblems] = useState<Partial<Record<keyof AffiliateForm, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statePicker, setStatePicker] = useState(false);
  const firstProblem = useMemo(() => Object.values(problems).find(Boolean) ?? '', [problems]);

  const set = (k: keyof AffiliateForm) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (problems[k]) setProblems((p) => ({ ...p, [k]: undefined }));
  };

  const send = async () => {
    if (busy) return;
    setError('');
    const p = affiliateProblems(form, STATES);
    setProblems(p);
    if (Object.keys(p).length) return;
    setBusy(true);
    try {
      await applyAsAffiliate(form);
      haptic.success();
      // Re-read: the server now has the application (linked to this account).
      await qc.invalidateQueries({ queryKey: ['affiliate-me'] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Your application did not go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const F = (k: keyof AffiliateForm, label: string, props: Partial<ComponentProps<typeof Field>> = {}) => (
    <>
      <Field label={label} value={String(form[k])} onChangeText={set(k)} {...props} />
      <FieldError text={problems[k]} />
    </>
  );

  return (
    <KeyboardPage style={s.page} contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}>
      <Text style={s.overline}>AFFILIATE PROGRAMME</Text>
      <Text style={s.title}>Earn by sharing Autobacs</Text>
      <Text style={s.lead}>
        Share your link with your followers. When they buy, you earn a commission on the order once it is delivered. We review every application by hand.
      </Text>

      <GroupTitle>ABOUT YOU</GroupTitle>
      {F('name', 'Full name', { icon: 'person-outline', autoCapitalize: 'words', maxLength: 120 })}
      {F('email', 'Email', { icon: 'mail-outline', keyboardType: 'email-address', autoCapitalize: 'none', maxLength: 200 })}
      {F('phone', 'Mobile number', { icon: 'call-outline', keyboardType: 'phone-pad', maxLength: 16 })}
      {F('website', 'Your channel or social link', { icon: 'link-outline', autoCapitalize: 'none', keyboardType: 'url', placeholder: 'https://instagram.com/yourname', maxLength: 500 })}
      <Text style={s.label}>Why would you be a good fit? (optional)</Text>
      <TextInput
        value={form.pitch}
        onChangeText={set('pitch')}
        style={s.input}
        multiline
        textAlignVertical="top"
        maxLength={2000}
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        accessibilityLabel="Why would you be a good fit?"
      />

      <GroupTitle>TAX AND PAYOUT</GroupTitle>
      <Text style={s.small}>Needed to pay you. Your PAN and bank account number are stored encrypted.</Text>
      <View style={{ height: spacing.md }} />
      {F('panNumber', 'PAN', { icon: 'card-outline', autoCapitalize: 'characters', maxLength: 10 })}
      {F('gstin', 'GSTIN (optional)', { icon: 'business-outline', autoCapitalize: 'characters', maxLength: 15 })}
      {F('accountHolderName', 'Account holder name', { icon: 'person-outline', autoCapitalize: 'words', maxLength: 120 })}
      {F('accountNumber', 'Bank account number', { icon: 'wallet-outline', keyboardType: 'number-pad', maxLength: 20, autoComplete: 'off' })}
      {F('ifsc', 'IFSC', { icon: 'git-branch-outline', autoCapitalize: 'characters', maxLength: 11 })}

      <GroupTitle>ADDRESS</GroupTitle>
      {F('line1', 'Address line 1', { icon: 'home-outline', maxLength: 200 })}
      {F('line2', 'Address line 2 (optional)', { maxLength: 200 })}
      {F('city', 'City', { icon: 'location-outline', autoCapitalize: 'words', maxLength: 100 })}
      <Text style={s.label}>State</Text>
      <PressScale onPress={() => setStatePicker(true)} style={s.select} accessibilityLabel={`State: ${form.state || 'not chosen'}`}>
        <Text style={[s.selectText, !form.state && { color: colors.steel }]}>{form.state || 'Choose your state'}</Text>
        <Ionicons name="chevron-down" size={16} color={colors.muted} />
      </PressScale>
      {problems.state ? <Text style={s.error}>{problems.state}</Text> : null}
      <View style={{ height: spacing.lg }} />
      {F('postalCode', 'PIN code', { icon: 'mail-open-outline', keyboardType: 'number-pad', maxLength: 6 })}

      <Pressable
        onPress={() => { setForm((f) => ({ ...f, acceptTerms: !f.acceptTerms })); setProblems((p) => ({ ...p, acceptTerms: undefined })); }}
        style={s.terms}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: form.acceptTerms }}
      >
        <Ionicons name={form.acceptTerms ? 'checkbox' : 'square-outline'} size={22} color={form.acceptTerms ? colors.green : colors.muted} />
        <Text style={s.termsText}>
          I accept the{' '}
          <Text style={s.termsLink} onPress={() => Linking.openURL(`${SITE}/affiliates/terms`).catch(() => {})}>Affiliate Programme Terms</Text>
        </Text>
      </Pressable>
      {problems.acceptTerms ? <Text style={s.error}>{problems.acceptTerms}</Text> : null}

      {firstProblem && !error ? <Text style={s.error}>Please check the highlighted fields.</Text> : null}
      {error ? <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <PremiumButton label={busy ? 'Sending…' : 'Send application'} variant="green" onPress={send} loading={busy} disabled={busy} style={{ marginTop: spacing.lg }} full />

      <Sheet visible={statePicker} onClose={() => setStatePicker(false)} title="Your state">
        {STATES.map((name) => (
          <Pressable
            key={name}
            onPress={() => { set('state')(name); setStatePicker(false); }}
            style={s.stateRow}
            accessibilityRole="button"
            accessibilityState={{ selected: form.state === name }}
          >
            <Text style={[s.stateText, form.state === name && { color: colors.green, fontFamily: font.semibold }]}>{name}</Text>
            {form.state === name && <Ionicons name="checkmark" size={18} color={colors.green} />}
          </Pressable>
        ))}
      </Sheet>
    </KeyboardPage>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  overline: { ...type.overline, color: colors.muted },
  title: { ...type.h1, color: colors.ink, marginTop: spacing.xs },
  h2: { ...type.h2, color: colors.ink, marginTop: spacing.xs, marginBottom: spacing.sm },
  lead: { ...type.body, color: colors.muted, marginTop: spacing.sm },
  body: { ...type.body, color: colors.ink2 },
  small: { ...type.small, color: colors.muted, marginTop: spacing.xs },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  link: { fontFamily: font.semibold, fontSize: fs(15), color: colors.green, marginTop: spacing.sm },
  code: { fontFamily: font.bold, color: colors.ink },
  // One line each: three side by side broke lakh amounts in the middle of the number.
  tiles: { gap: spacing.sm },
  tile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  tileWords: { flex: 1, minWidth: 0 },
  tileLabel: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  tileValue: { fontFamily: font.bold, fontSize: fs(17), color: colors.ink },
  tileHint: { ...type.caption, color: colors.muted, marginTop: 2 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink2, marginBottom: 6 },
  input: {
    minHeight: 100, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
    padding: spacing.md, fontFamily: font.regular, fontSize: fs(15), color: colors.ink, marginBottom: spacing.lg,
  },
  select: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingHorizontal: spacing.lg,
    backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
  },
  selectText: { fontFamily: font.regular, fontSize: fs(15), color: colors.ink },
  terms: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  termsText: { ...type.body, color: colors.ink2, flex: 1 },
  termsLink: { color: colors.green, fontFamily: font.semibold },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
  stateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  stateText: { ...type.body, color: colors.ink },
});
