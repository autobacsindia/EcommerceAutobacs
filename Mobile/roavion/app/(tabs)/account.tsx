/**
 * Account — the customer's hub: who they are, their orders, and the settings a
 * phone app is expected to have.
 *
 * Signed out, it is a short invitation to sign in rather than a wall of
 * disabled rows.
 */
import { useCallback, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { colors, elevation, font, radius, spacing, type, fs } from '../../src/theme';
import { Image } from 'expo-image';
import { PremiumButton, PressScale, Shimmer } from '../../src/ui';
import { useApp } from '../../src/store';
import { BrandHeader, BrandIconButton } from '../../src/components/AppHeader';
import { PARTNERSHIP_URL, PRIVACY_URL, SITE, SUPPORT_EMAIL, SUPPORT_PHONE, WHATSAPP_URL } from '../../src/support';
import { AccountTypeQuestion, KarmaCard, VerifyEmailBanner } from '../../src/account/AccountCards';
import { isBusiness } from '../../src/account/accountTypeRules';
import { fetchDeletionPreview } from '../../src/api/account';
import { blockerAlert, deletionConfirmMessage, deletionErrorMessage } from '../../src/account/deletionRules';
import { askApple, appleSignInAvailable } from '../../src/auth/appleSignIn';
import { isAppleCancel } from '../../src/auth/appleRules';
import { useFeatureFlags } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

const BADGE = require('../../assets/icon.png');


type Row = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  danger?: boolean;
};

function RowList({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <View style={{ marginTop: spacing.xl }}>
      <Text style={s.groupTitle}>{title}</Text>
      <View style={s.group}>
        {rows.map((r, i) => (
          <PressScale
            key={r.label}
            onPress={r.onPress}
            haptic="selection"
            scaleTo={0.985}
            style={[s.row, i < rows.length - 1 && s.rowBorder]}
            accessibilityLabel={r.label}
          >
            <View style={[s.rowIcon, r.danger && { backgroundColor: colors.redSoft }]}>
              <Ionicons name={r.icon} size={18} color={r.danger ? colors.red : colors.green} />
            </View>
            <Text style={[s.rowLabel, r.danger && { color: colors.red }]} numberOfLines={1}>{r.label}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.chrome} />
          </PressScale>
        ))}
      </View>
    </View>
  );
}

export default function AccountScreen() {
  // Feature switches (Developer head): a switched-off feature's row is hidden. Unknown → shown.
  const flags = useFeatureFlags();
  const on = (key: string) => flags?.[key] !== false;
  const router = useRouter();
  const { customer, signOut, deleteAccount, garage, refreshCustomer } = useApp();
  const [deleting, setDeleting] = useState(false);

  // Back on this tab: pick up a new photo, a verified email or an account-type
  // change made on the website. Offline, it quietly keeps what it had.
  const signedInId = customer?.id;
  useFocusEffect(useCallback(() => {
    if (signedInId) void refreshCustomer();
  }, [signedInId, refreshCustomer]));

  const open = (url: string) => Linking.openURL(url).catch(() => {});

  const confirmSignOut = () =>
    Alert.alert('Sign out', 'You can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
    ]);

  // Apple (rule 5.1.1(v)) and Google Play both require deleting the account
  // INSIDE the app. Orders are financial records, so the server keeps them and
  // removes the customer's details instead (POST /auth/me/delete).
  const finishDeletion = async () => {
    setDeleting(true);
    try {
      // Signed in with Apple: ask Apple once more, so the server can revoke
      // Apple's grant (Apple asks apps to). Closing the sheet stops the deletion.
      let appleCode: string | null = null;
      if (customer?.appleLinked && Platform.OS === 'ios' && (await appleSignInAvailable())) {
        try {
          appleCode = (await askApple()).authorizationCode;
        } catch (err) {
          if (isAppleCancel(err)) return;
          // Apple not answering must not block the deletion; the server skips revoking.
        }
      }
      await deleteAccount(appleCode);
      Alert.alert('Account deleted', 'Your account has been deleted. Thank you for shopping with Autobacs.');
      router.replace('/');
    } catch (err) {
      Alert.alert('Delete my account', deletionErrorMessage(err as { code?: string; status?: number; message?: string }));
    } finally {
      setDeleting(false);
    }
  };

  const requestDeletion = async () => {
    if (deleting) return;
    setDeleting(true);
    let preview;
    try {
      preview = await fetchDeletionPreview();
    } catch (err) {
      Alert.alert('Delete my account', deletionErrorMessage(err as { status?: number }));
      return;
    } finally {
      setDeleting(false);
    }
    if (!preview.canDelete && preview.blocker) {
      const b = blockerAlert(preview.blocker);
      Alert.alert(b.title, b.message, [
        ...(b.contact ? [{ text: 'WhatsApp us', onPress: () => open(WHATSAPP_URL) }] : []),
        { text: 'OK', style: 'cancel' as const },
      ]);
      return;
    }
    Alert.alert('Delete my account?', deletionConfirmMessage(preview.loyaltyPointsLost), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: () => void finishDeletion() },
    ]);
  };

  const initial = customer?.name?.trim().slice(0, 1).toUpperCase() || 'A';

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={{ paddingBottom: spacing.xxl }} showsVerticalScrollIndicator={false}>
        {/* WhatsApp-style: large bold title, then the profile as a chat row. */}
        <BrandHeader
          title="Account"
          subtitle="Your orders, your car and your rewards"
          overlap
          right={<BrandIconButton icon="settings-outline" label="Settings" onPress={() => router.push('/settings')} />}
        />

        <View style={s.top}>
          {customer === undefined ? (
            <View style={[s.group, s.profile]}>
              <Shimmer width={56} height={56} radius={28} />
              <View style={{ flex: 1, gap: 8 }}>
                <Shimmer width="60%" height={16} />
                <Shimmer width="80%" height={12} />
              </View>
            </View>
          ) : customer ? (
            <>
              <PressScale
                onPress={() => router.push('/profile')}
                haptic="selection"
                scaleTo={0.985}
                style={[s.group, s.profile]}
                accessibilityLabel={`${customer.name || 'Your profile'}. Edit profile`}
              >
                <View style={s.avatar}>
                  {customer.avatar ? (
                    <Image source={{ uri: customer.avatar }} style={s.avatarImg} contentFit="cover" />
                  ) : (
                    <Text style={s.avatarText}>{initial}</Text>
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>{customer.name || 'Autobacs customer'}</Text>
                  <Text style={s.email} numberOfLines={1}>{customer.email}</Text>
                  {isBusiness(customer.accountType) ? <Text style={s.tag}>Business account</Text> : null}
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.chrome} />
              </PressScale>
              <VerifyEmailBanner customer={customer} />
              <AccountTypeQuestion customer={customer} />
              <KarmaCard />
            </>
          ) : (
            <View style={[s.group, s.signedOut]}>
              <View style={s.profileRow}>
                <Image source={BADGE} style={s.avatar} contentFit="cover" />
                <View style={{ flex: 1 }}>
                  <Text style={s.name}>Sign in to Autobacs</Text>
                  <Text style={s.email}>Track orders, save your car and check out faster.</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg }}>
                <PremiumButton label="Sign in" variant="green" onPress={() => router.push('/login')} style={{ flex: 1 }} />
                <PremiumButton label="Register" variant="outline" onPress={() => router.push('/register')} style={{ flex: 1 }} />
              </View>
            </View>
          )}
        </View>

        <View style={{ paddingHorizontal: spacing.lg }}>
        {customer && (
          <RowList
            title="Orders"
            rows={[
              { icon: 'receipt-outline', label: 'My orders', onPress: () => router.push('/orders') },
              { icon: 'notifications-outline', label: 'Updates', onPress: () => router.push('/notifications') },
              { icon: 'location-outline', label: 'My addresses', onPress: () => router.push('/addresses') },
              { icon: 'cube-outline', label: 'Track a parcel', onPress: () => router.push('/track') },
              { icon: 'repeat-outline', label: 'Returns', onPress: () => open(`${SITE}/returns`) },
            ]}
          />
        )}

        <RowList
          title="My stuff"
          rows={[
            {
              icon: 'car-sport-outline',
              label: garage ? `My garage · ${garage.make}${garage.model ? ` ${garage.model}` : ''}` : 'Add your car',
              onPress: () => router.push('/garage'),
            },
            ...(on('saved') ? [{ icon: 'heart-outline' as const, label: 'Saved items', onPress: () => router.push('/saved') }] : []),
            ...(customer && on('reviews')
              ? [{ icon: 'chatbubble-ellipses-outline' as const, label: 'My reviews', onPress: () => router.push('/my-reviews') }]
              : []),
            ...(on('reels')
              ? [
                  { icon: 'film-outline' as const, label: 'My reels', onPress: () => router.push(customer ? '/reels/mine' : '/login?next=/reels/mine') },
                  { icon: 'bookmark-outline' as const, label: 'Saved reels', onPress: () => router.push(customer ? '/reels/saved' : '/login?next=/reels/saved') },
                ]
              : []),
          ]}
        />

        <RowList
          title="Help"
          rows={[
            { icon: 'call-outline', label: 'Call us', onPress: () => open(`tel:${SUPPORT_PHONE}`) },
            { icon: 'logo-whatsapp', label: 'WhatsApp a specialist', onPress: () => open(WHATSAPP_URL) },
            { icon: 'mail-outline', label: 'Email support', onPress: () => open(`mailto:${SUPPORT_EMAIL}`) },
            {
              icon: 'help-buoy-outline',
              label: customer ? 'Messages and support requests' : 'Send us a message',
              onPress: () => router.push(customer ? '/support' : '/support/new'),
            },
            { icon: 'help-circle-outline', label: 'Help centre', onPress: () => open(`${SITE}/help`) },
            { icon: 'chatbubbles-outline', label: 'Common questions', onPress: () => open(`${SITE}/faq`) },
            { icon: 'calendar-outline', label: 'Book a consultation', onPress: () => router.push('/consultation') },
            ...(customer ? [] : [{ icon: 'cube-outline' as const, label: 'Track a parcel', onPress: () => router.push('/track') }]),
            ...(on('installers') ? [{ icon: 'map-outline' as const, label: 'Find an installer', onPress: () => router.push('/installers') }] : []),
          ]}
        />

        <RowList
          title="Read and watch"
          rows={[
            { icon: 'book-outline', label: 'Blog', onPress: () => open(`${SITE}/blog`) },
            { icon: 'images-outline', label: 'Photo gallery', onPress: () => open(`${SITE}/blog/gallery`) },
            { icon: 'videocam-outline', label: 'Videos', onPress: () => open(`${SITE}/blog/videos`) },
            { icon: 'newspaper-outline', label: 'Press and media', onPress: () => open(`${SITE}/media`) },
          ]}
        />

        <RowList
          title="About"
          rows={[
            { icon: 'shield-outline', label: 'Privacy policy', onPress: () => open(PRIVACY_URL) },
            { icon: 'document-text-outline', label: 'Terms and conditions', onPress: () => open(`${SITE}/terms`) },
            { icon: 'car-outline', label: 'Shipping and delivery', onPress: () => open(`${SITE}/shipping`) },
            { icon: 'ribbon-outline', label: 'Warranty', onPress: () => open(`${SITE}/warranty`) },
            { icon: 'information-circle-outline', label: 'About us', onPress: () => open(`${SITE}/about`) },
            { icon: 'storefront-outline', label: 'Contact us', onPress: () => open(`${SITE}/contact`) },
            { icon: 'briefcase-outline', label: 'Careers', onPress: () => open(`${SITE}/careers`) },
            { icon: 'people-outline', label: 'Become our partner', onPress: () => open(PARTNERSHIP_URL) },
            { icon: 'globe-outline', label: 'Visit our website', onPress: () => open(SITE) },
          ]}
        />

        {customer && (
          <RowList
            title="Account"
            rows={[
              { icon: 'person-circle-outline', label: 'Edit profile', onPress: () => router.push('/profile') },
              ...(isBusiness(customer.accountType)
                ? [{ icon: 'business-outline' as const, label: 'Business account · GST details', onPress: () => router.push('/business') }]
                : []),
              { icon: 'people-outline', label: 'Affiliate programme', onPress: () => router.push('/affiliate') },
              { icon: 'log-out-outline', label: 'Sign out', onPress: confirmSignOut },
              {
                icon: 'trash-outline',
                label: deleting ? 'Deleting…' : 'Delete my account',
                onPress: () => void requestDeletion(),
                danger: true,
              },
            ]}
          />
        )}

          <Text style={s.version}>Autobacs v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  /** The profile card rides the green band's lower edge. */
  top: { paddingHorizontal: spacing.lg, marginTop: -34 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.lg },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  signedOut: { padding: spacing.lg },

  avatar: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: colors.green, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontFamily: font.extrabold, fontSize: fs(22), color: colors.white },
  avatarImg: { width: 56, height: 56 },
  tag: { ...type.caption, color: colors.green, marginTop: 2 },
  name: { fontFamily: font.bold, fontSize: fs(17), color: colors.ink },
  email: { ...type.small, color: colors.muted, marginTop: 2 },

  groupTitle: { ...type.overline, color: colors.muted, marginBottom: spacing.sm, marginLeft: 4 },
  group: { backgroundColor: colors.card, borderRadius: radius.xl, ...elevation.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.md, minHeight: 60 },
  // Chat-row divider: inset to start after the round icon.
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, fontFamily: font.medium, fontSize: fs(15), color: colors.ink },

  version: { ...type.caption, color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
});
