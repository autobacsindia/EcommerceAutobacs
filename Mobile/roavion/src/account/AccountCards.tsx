/**
 * Cards on the Account tab that only show for a signed-in customer:
 *  - VerifyEmailBanner: the website profile's "Email not verified" banner + resend
 *  - KarmaCard: the Karma Points balance (tap → history)
 *  - AccountTypeQuestion: the one-time "business or personal?" the server asks
 *    new accounts (the website's AccountTypePrompt), as a card, not a pop-up
 *
 * Each says only what the server confirmed: a failed check shows nothing (or an
 * error), never a "verified" / "saved" it did not get.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { fetchVerificationStatus, resendVerification, saveAccountType } from '../api/me';
import { fetchKarma } from '../api/loyalty';
import { karmaValue } from './karmaRules';
import { useApp } from '../store';
import type { Customer } from '../api/account';
import { colors, elevation, font, fs, inr, radius, spacing, type } from '../theme';
import { PremiumButton, PressScale, useToast } from '../ui';
import { Text } from '../ui/selectable';

export function VerifyEmailBanner({ customer }: { customer: Customer }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const status = useQuery({
    queryKey: ['verification-status', customer.id],
    queryFn: ({ signal }) => fetchVerificationStatus(signal),
    staleTime: 60_000,
  });
  // Unknown (loading / offline) or verified: no banner.
  if (!status.data || status.data.isVerified) return null;

  const resend = async () => {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      setNote(await resendVerification(customer.email));
    } catch (err) {
      const msg = (err as Error)?.message || 'Could not send the email. Please try again later.';
      toast.show({ message: msg, tone: 'error' });
      // "Already verified": the banner was out of date — re-check.
      qc.invalidateQueries({ queryKey: ['verification-status', customer.id] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.verify} accessibilityRole="alert">
      <View style={s.verifyHead}>
        <Ionicons name="mail-unread-outline" size={20} color={colors.ink2} />
        <Text style={s.verifyTitle}>Please verify your email</Text>
      </View>
      <Text style={s.verifyBody}>
        We sent a link to {status.data.email || customer.email}. Verifying it keeps your account secure and lets you use every feature.
      </Text>
      {note ? <Text style={s.verifyNote}>{note}</Text> : null}
      <PremiumButton
        label={busy ? 'Sending…' : 'Resend verification email'}
        variant="outline"
        size="sm"
        onPress={resend}
        loading={busy}
        disabled={busy}
        style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}
      />
    </View>
  );
}

export function KarmaCard() {
  const router = useRouter();
  const q = useQuery({ queryKey: ['karma'], queryFn: ({ signal }) => fetchKarma(signal), staleTime: 60_000 });
  if (!q.data || !q.data.enabled) return null;
  const k = q.data;
  return (
    <PressScale onPress={() => router.push('/karma')} haptic="selection" scaleTo={0.98} style={s.karma} accessibilityLabel={`Karma Points: ${k.balance}. Opens your history.`}>
      <View style={s.karmaIcon}><Ionicons name="sparkles" size={20} color={colors.gold} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.karmaLabel}>KARMA POINTS</Text>
        <View style={s.karmaNumbers}>
          <Text style={s.karmaValue}>{k.balance.toLocaleString('en-IN')}</Text>
          {k.pointValue > 0 && k.balance > 0 ? <Text style={s.karmaWorth}>≈ {inr(karmaValue(k.balance, k.pointValue))}</Text> : null}
        </View>
      </View>
      <Text style={s.karmaLink}>History</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.chrome} />
    </PressScale>
  );
}

export function AccountTypeQuestion({ customer }: { customer: Customer }) {
  const router = useRouter();
  const toast = useToast();
  const { patchCustomer } = useApp();
  const [busy, setBusy] = useState(false);
  if (customer.role !== 'customer' || customer.accountTypePending !== true) return null;

  const personal = async () => {
    if (busy) return;
    setBusy(true);
    try {
      patchCustomer(await saveAccountType('personal'));
      toast.show({ message: 'Thanks — saved as a personal account', tone: 'success' });
    } catch (err) {
      toast.show({ message: (err as Error)?.message || 'Could not save. Please try again.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.question}>
      <Text style={s.questionTitle}>Is this account for you, or for a business?</Text>
      <Text style={s.questionBody}>Business accounts get a GST invoice and pay regular prices. Offers and coupons are for personal customers.</Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
        <PremiumButton label="Personal" variant="green" size="sm" onPress={personal} loading={busy} disabled={busy} style={{ flex: 1 }} />
        <PremiumButton label="Business" variant="outline" size="sm" onPress={() => router.push('/business')} disabled={busy} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  verify: { marginTop: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.goldSoft, borderWidth: 1, borderColor: colors.gold },
  verifyHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  verifyTitle: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  verifyBody: { ...type.small, color: colors.ink2, marginTop: spacing.xs },
  verifyNote: { ...type.small, color: colors.green, marginTop: spacing.sm },

  karma: {
    marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg,
    backgroundColor: colors.card, borderRadius: radius.lg, ...elevation.e1,
  },
  karmaIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' },
  karmaLabel: { ...type.overline, color: colors.muted },
  karmaNumbers: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.sm },
  karmaValue: { fontFamily: font.bold, fontSize: fs(18), color: colors.ink },
  karmaWorth: { fontFamily: font.regular, fontSize: fs(13), color: colors.muted },
  karmaLink: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },

  question: { marginTop: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.greenFaint, borderWidth: 1, borderColor: colors.greenSoft },
  questionTitle: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  questionBody: { ...type.small, color: colors.ink2, marginTop: spacing.xs },
});
