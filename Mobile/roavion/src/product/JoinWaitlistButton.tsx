/**
 * "Join the waiting list" for an item on BACKORDER (the product, or the chosen
 * model) — the website's JoinWaitlistButton.
 *
 * Backorder items cannot be added to the cart (the server refuses them); instead the
 * shopper leaves a mobile number and the sales team calls about availability. There
 * is no automatic email. Signed-in only, like the back-in-stock alert. The button
 * says "You're on the waiting list" only once the SERVER has the request.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { findMyWaitlist, joinWaitlist, leaveWaitlist } from '../api/productExtras';
import { useApp } from '../store';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton, Sheet, haptic, useToast } from '../ui';
import { isValidIndianMobile } from './productRules';
import { Text } from '../ui/selectable';

export function JoinWaitlistButton({ productId, variantId = null, slug }: { productId: string; variantId?: string | null; slug: string }) {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { customer } = useApp();
  const key = ['waitlist', customer?.id ?? null, productId, variantId ?? null];
  const [asking, setAsking] = useState(false);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mine = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => findMyWaitlist(productId, variantId, signal),
    enabled: !!customer,
  });
  const requestId = customer ? mine.data ?? null : null;

  const open = () => {
    if (!customer) {
      router.push(`/login?next=${encodeURIComponent(`/product/${slug}`)}` as Href);
      return;
    }
    setPhone((customer.phone ?? '').replace(/\D/g, '').slice(-10));
    setError('');
    setAsking(true);
  };

  const join = async () => {
    if (busy) return; // a double tap must not send twice
    if (!isValidIndianMobile(phone)) return setError('Enter a valid 10-digit mobile number');
    setBusy(true);
    setError('');
    try {
      const id = await joinWaitlist(productId, variantId, phone);
      qc.setQueryData(key, id);
      haptic.success();
      setAsking(false);
      toast.show({ message: "You're on the waiting list — our team will call you about availability.", tone: 'success' });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Could not add you to the list. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    if (!requestId || busy) return;
    setBusy(true);
    try {
      await leaveWaitlist(requestId);
      qc.setQueryData(key, null);
      toast.show({ message: "Okay — we've taken you off the waiting list." });
    } catch (err) {
      toast.show({ message: (err as Error)?.message || 'Could not update. Please try again.', icon: 'alert-circle-outline' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {requestId ? (
        <PremiumButton
          label="On the list · Leave"
          icon="checkmark"
          variant="outline"
          size="sm"
          onPress={leave}
          loading={busy}
          haptic={false}
          accessibilityLabel="You're on the waiting list. Tap to leave it"
        />
      ) : (
        <PremiumButton
          label="Join the waiting list"
          icon="list-outline"
          variant="green"
          size="sm"
          onPress={open}
          loading={!!customer && mine.isLoading}
          haptic={false}
        />
      )}
      <Sheet
        visible={asking}
        onClose={() => { if (!busy) setAsking(false); }}
        title="Join the waiting list"
        footer={<PremiumButton label="Join the waiting list" onPress={join} loading={busy} disabled={busy} full />}
      >
        <Text style={s.lead}>This item is on backorder. Our team will call you when it&apos;s available.</Text>
        <Text style={s.label}>Your mobile number</Text>
        <View style={[s.field, !!error && { borderColor: colors.red }]}>
          <Text style={s.prefix}>+91</Text>
          <TextInput
            value={phone}
            onChangeText={(v) => { setPhone(v); if (error) setError(''); }}
            style={s.input}
            placeholder="98765 43210"
            placeholderTextColor={colors.steel}
            selectionColor={colors.green}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            autoComplete="tel"
            maxLength={14}
            accessibilityLabel="Your mobile number"
          />
        </View>
        {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
      </Sheet>
    </>
  );
}

const s = StyleSheet.create({
  lead: { ...type.small, color: colors.ink2 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.lg, marginBottom: spacing.sm },
  field: {
    flexDirection: 'row', alignItems: 'center', minHeight: 48, borderRadius: radius.md, borderWidth: 1,
    borderColor: colors.line, backgroundColor: colors.page, paddingHorizontal: spacing.md,
  },
  prefix: { fontFamily: font.medium, fontSize: fs(15), color: colors.muted, marginRight: spacing.sm },
  input: { flex: 1, fontFamily: font.regular, fontSize: fs(15), color: colors.ink, paddingVertical: spacing.sm },
  error: { fontFamily: font.medium, fontSize: fs(13), color: colors.red, marginTop: spacing.sm },
});
