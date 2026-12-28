/** Company, documents, bank (last 4 only), sign out, sign out everywhere. */
import { View } from 'react-native';
import { router } from 'expo-router';
import { SUPPORT } from '../../src/lib/support';
import { confirm } from '../../src/lib/dialog';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { useMutation } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { useAccount, useSession } from '../../src/auth/session';
import { unregisterPush } from '../../src/push/push';
import { colors, spacing, themed } from '../../src/theme';
import { Banner, Button, Divider, Logo, Screen, Section, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';


export default function Profile() {
  const account = useAccount();
  const { signOut } = useSession();

  const everywhere = useMutation({
    // This phone's pop-ups first, while the token still works: logout-all ends
    // it, and the server then also forgets every phone of this account.
    mutationFn: async () => {
      await unregisterPush();
      await api.signOutEverywhere();
    },
    onSuccess: () => void signOut(),
  });

  const confirmEverywhere = async () => {
    const yes = await confirm({
      title: 'Sign out on every phone?',
      message: 'Anyone signed in to this account, on any device, will need to sign in again.',
      ok: 'Sign out everywhere',
      destructive: true,
    });
    if (yes) everywhere.mutate();
  };

  return (
    <Screen edges={['top']}>
      <View style={styles.top}>
        <Logo size={34} />
        <Pressable onPress={() => router.push('/settings')} style={styles.gear} accessibilityRole="button" accessibilityLabel="Settings" hitSlop={8}>
          <Ionicons name="settings-outline" size={20} color={colors.green} />
        </Pressable>
      </View>
      <T kind="display" style={{ fontSize: 26, marginTop: spacing.lg, marginBottom: spacing.lg }}>
        Profile
      </T>

      <Section title="Company">
        <Row label="Name" value={account.companyName} />
        <Row label="Contact" value={account.contactName} />
        <Row label="Mobile" value={account.phone ? `+91 ${account.phone}` : '—'} />
        <Row label="Email" value={account.email} />
        <Row label="City" value={account.city} />
        <Divider />
        <Row label="GSTIN" value={account.gstin} />
        <Row label="PAN" value={account.pan} />
      </Section>

      <Section title="Bank and documents" hint={`To change these, email ${SUPPORT.email} from your registered email — procurement re-checks every bank change.`}>
        <Row label="Account" value={account.bank.accountLast4 ? `•••• ${account.bank.accountLast4}` : '—'} />
        <Row label="IFSC" value={account.bank.ifsc} />
        {account.bank.upiId ? <Row label="UPI" value={account.bank.upiId} /> : null}
        <Divider />
        <Doc label="GST certificate" ok={account.hasGstCertificate} />
        <Doc label="Cancelled cheque" ok={account.hasCancelledCheque} />
      </Section>

      <Section title="Help" hint={`Questions about an enquiry, a payment or a product check: ${SUPPORT.email}`}>
        <Button label="Settings" variant="ghost" icon="settings-outline" onPress={() => router.push('/settings')} />
        <Button label="Godowns" variant="ghost" icon="business-outline" onPress={() => router.push('/godowns')} />
        <Button label="Help and contact" variant="ghost" icon="help-circle-outline" onPress={() => router.push('/help')} />
      </Section>

      {everywhere.isError ? <Banner tone="error">{errorMessage(everywhere.error)}</Banner> : null}
      <View style={{ gap: spacing.sm }}>
        <Button label="Sign out" variant="outline" icon="log-out-outline" onPress={() => void signOut()} />
        <Button label="Sign out everywhere" variant="danger" onPress={() => void confirmEverywhere()} loading={everywhere.isPending} />
      </View>
      <T kind="caption" style={{ textAlign: 'center', marginTop: spacing.xl }}>
        RV Partner {Constants.expoConfig?.version ?? ''}
      </T>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <T kind="small" style={{ width: 90 }}>
        {label}
      </T>
      <T style={{ flex: 1, color: colors.ink }} selectable>
        {value || '—'}
      </T>
    </View>
  );
}

function Doc({ label, ok }: { label: string; ok: boolean }) {
  return (
    <View style={styles.row}>
      <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle-outline'} size={18} color={ok ? colors.green : colors.gold} style={{ marginRight: 8 }} />
      <T style={{ flex: 1, color: colors.ink }}>{label}</T>
      <T kind="small">{ok ? 'Received' : 'Missing'}</T>
    </View>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gear: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
}));
