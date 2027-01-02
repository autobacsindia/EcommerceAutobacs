/**
 * Checkout — address, the server's totals, then payment.
 *
 * THE MONEY RULE. The app sends a delivery address and the items it wants; the
 * SERVER prices the order, creates the Razorpay order and verifies the payment
 * signature. Nothing on this screen can change what is charged.
 *
 * Payment runs inside a WebView loading Razorpay's own checkout, which is what
 * lets this work in Expo Go for testing. The page is built locally and the only
 * thing it ever posts back is Razorpay's payment id and signature, which the
 * server then verifies. A native SDK can replace this later without any change
 * to the backend.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Modal, ScrollView, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { api, ApiError } from '../src/api/client';
import { fetchOrder } from '../src/api/account';
import { afterCheck, attemptKeyFor, checkoutFingerprint, classifyCreatePaymentError, keyAfterRefusal, markPaid, nextPayAction, recallPending, rememberPending, type AttemptKey, type PendingOrder } from '../src/checkout/pendingOrder';
import * as Crypto from 'expo-crypto';
import { Photo } from '../src/components/ui';
import { colors, elevation, font, inr, radius, spacing, type, fs } from '../src/theme';
import { Card, EmptyState, ErrorState, Overline, PremiumButton, haptic } from '../src/ui';
import { useApp } from '../src/store';
import { ADDRESS_FIELD_TEXT, ADDRESS_LIMITS, firstAddressProblem } from '../src/deliveryAddress';
import { PushPrompt } from '../src/notifications/PushPrompt';
import { fetchKarma } from '../src/api/loyalty';
import { KarmaBox, PromoBox, QuoteRows } from '../src/checkout/CheckoutExtras';
import { couponRefusal, referralNote, rupeesExact } from '../src/checkout/summary';
import { useCheckoutQuote } from '../src/checkout/useCheckoutQuote';
import { KeyboardPage, type KeyboardPageRef } from '../src/ui/KeyboardPage';
import {
  addressFromSaved, paymentLinkAction, pickStartAddress, sameAddress, updatesOrderFields, updatesProblem,
} from '../src/checkout/checkoutChoices';
import { fetchAddresses, MAX_ADDRESSES, saveAddresses, toSavedAddress, type SavedAddress } from '../src/api/profile';
import { PARTNERSHIP_URL, PRIVACY_URL, TERMS_URL } from '../src/support';
import { Pressable, Text } from '../src/ui/selectable';

interface Address {
  fullName: string;
  phone: string;
  /** House name / flat / building no. (src/deliveryAddress.ts) */
  houseNumber: string;
  /** Street / Area */
  addressLine1: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
}

/** Autofill hints per field (look/UX only — the values are sent exactly as typed). */
const AUTOFILL: Record<keyof Address, Pick<TextInputProps, 'autoComplete' | 'textContentType' | 'autoCapitalize'>> = {
  fullName: { autoComplete: 'name', textContentType: 'name', autoCapitalize: 'words' },
  phone: { autoComplete: 'tel', textContentType: 'telephoneNumber', autoCapitalize: 'none' },
  houseNumber: { autoComplete: 'address-line1', textContentType: 'streetAddressLine1', autoCapitalize: 'words' },
  addressLine1: { autoComplete: 'address-line2', textContentType: 'streetAddressLine2', autoCapitalize: 'words' },
  landmark: { autoComplete: 'off', autoCapitalize: 'words' },
  city: { autoComplete: 'postal-address-locality', textContentType: 'addressCity', autoCapitalize: 'words' },
  state: { autoComplete: 'postal-address-region', textContentType: 'addressState', autoCapitalize: 'words' },
  postalCode: { autoComplete: 'postal-code', textContentType: 'postalCode', autoCapitalize: 'none' },
};

const EMPTY: Address = {
  fullName: '', phone: '', houseNumber: '', addressLine1: '', landmark: '', city: '', state: '', postalCode: '',
};

/** Razorpay's own checkout page, built here so no third-party page is loaded. */
function razorpayPage(opts: { key: string; orderId: string; amount: number; name: string; email: string; phone: string }) {
  const json = JSON.stringify(opts).replace(/</g, '\\u003c');
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#eef1f0;font-family:-apple-system,Roboto,sans-serif}
.w{display:flex;height:100%;align-items:center;justify-content:center;color:#5f6363}</style>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script></head>
<body><div class="w">Opening secure payment…</div>
<script>
  var o = ${json};
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  try {
    var rzp = new Razorpay({
      key: o.key,
      order_id: o.orderId,
      amount: o.amount,
      currency: 'INR',
      name: 'Autobacs',
      description: 'Order payment',
      prefill: { name: o.name, email: o.email, contact: o.phone },
      theme: { color: '#0a5c33' },
      // Lets Razorpay show the phone's UPI apps (GPay, PhonePe…) inside this WebView.
      webview_intent: true,
      modal: { ondismiss: function () { post({ type: 'cancelled' }); } },
      handler: function (r) { post({ type: 'paid', response: r }); }
    });
    rzp.on('payment.failed', function (e) {
      post({ type: 'failed', message: (e && e.error && e.error.description) || 'Payment failed' });
    });
    rzp.open();
  } catch (e) { post({ type: 'failed', message: String(e && e.message || e) }); }
</script></body></html>`;
}

export default function CheckoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { cart, cartError, customer, refreshCart } = useApp();
  const queryClient = useQueryClient();
  const scrollRef = useRef<KeyboardPageRef>(null);

  const [address, setAddress] = useState<Address>({
    ...EMPTY,
    fullName: customer?.name ?? '',
    phone: customer?.phone ?? '',
  });
  /*
    Order updates, as on the website: WhatsApp and email both ticked by default,
    at least one must stay on. The server sends WhatsApp updates only for an
    order saved with whatsappOptIn: true.
  */
  const [whatsappUpdates, setWhatsappUpdates] = useState(true);
  const [emailUpdates, setEmailUpdates] = useState(true);
  const [updatesEmail, setUpdatesEmail] = useState(customer?.email ?? '');
  const updates = { whatsapp: whatsappUpdates, email: emailUpdates, emailAddress: updatesEmail };
  const updatesError = updatesProblem(updates);
  // Unticked and never remembered: consent is given for THIS order (as on the website).
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  /*
    Saved addresses: the default one fills the form on arrival (only if nothing
    was typed yet), any other is one tap away, and a new address is saved to
    the address book once the order is placed.
  */
  const saved = useQuery({
    queryKey: ['addresses'],
    queryFn: ({ signal }) => fetchAddresses(signal),
    enabled: !!customer,
    staleTime: 60_000,
  });
  const [saveThisAddress, setSaveThisAddress] = useState(true);
  // Once, when the list first arrives (React's "adjust state while rendering").
  const [prefillDone, setPrefillDone] = useState(false);
  if (!prefillDone && saved.data) {
    setPrefillDone(true);
    const start = pickStartAddress(saved.data);
    if (start && !address.addressLine1.trim() && !address.postalCode.trim()) setAddress(addressFromSaved(start));
  }
  const savedList = saved.data ?? [];
  const isSavedAddress = savedList.some((a) => sameAddress(addressFromSaved(a), address));
  const canSaveAddress = !!customer && !isSavedAddress && savedList.length < MAX_ADDRESSES;

  /** "Use my Karma Points": intent only. The server decides how many, and their worth. */
  const [useKarma, setUseKarma] = useState(false);
  const karma = useQuery({
    queryKey: ['karma'],
    queryFn: ({ signal }) => fetchKarma(signal),
    enabled: !!customer,
    staleTime: 60_000,
  });
  /**
   * The server's price for exactly what is on screen: cart, the coupon on the cart,
   * points and the delivery PIN. Shown as it comes; the order is priced again by
   * the server when it is placed.
   */
  const pricing = useCheckoutQuote({
    items: cart.items,
    couponCode: cart.couponCode,
    useKarma,
    pin: address.postalCode,
  });
  const quote = pricing.quote;
  const offersAllowed = quote?.offersAllowed !== false;
  const showKarma = offersAllowed && !!karma.data?.enabled && karma.data.balance > 0;
  /** A coupon on the cart that the server refuses would fail the order: fix it first. */
  const couponError = pricing.settled ? couponRefusal(quote) : null;
  const couponBlocked = offersAllowed && !!cart.couponCode && !!couponError;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pay, setPay] = useState<{ html: string; orderId: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /**
   * The unpaid order from an earlier attempt on this screen. Re-tapping "Place
   * order and pay" after a cancelled or failed payment re-opens payment for it
   * instead of creating a duplicate order (src/checkout/pendingOrder.ts).
   */
  const pendingRef = useRef<PendingOrder | null>(null);
  const owner = customer?.id ?? 'guest';
  /** This screen's, or the one from checkout before it was closed and reopened. */
  const getPending = () => pendingRef.current ?? recallPending(owner);
  const setPending = (p: PendingOrder | null) => {
    pendingRef.current = p;
    rememberPending(owner, p);
  };
  /** Idempotency-Key for POST /orders, kept for the same cart + address until an order exists. */
  const attemptKeyRef = useRef<AttemptKey | null>(null);
  // Razorpay took the money but the server has not confirmed it yet: the button
  // then only re-checks that payment, it never opens a new one.
  const [unconfirmed, setUnconfirmed] = useState(false);
  // Points were spent (or not) by the order just placed: re-read the balance next time.
  useEffect(() => {
    if (done) queryClient.invalidateQueries({ queryKey: ['karma'] });
  }, [done, queryClient]);
  /** Purely visual: which address field has focus (green outline). */
  const [focused, setFocused] = useState<keyof Address | null>(null);
  /** The address boxes, so the keyboard's "next" key can move to the following one. */
  const addressInputs = useRef<Partial<Record<keyof Address, TextInputInstance | null>>>({});

  // An error is shown at the end of the form — bring it into view.
  useEffect(() => {
    if (error) setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
  }, [error]);

  const set = (key: keyof Address) => (value: string) => setAddress((a) => ({ ...a, [key]: value }));

  const missing = useMemo(() => {
    // House no. and street have their own rule (below); these just need text.
    const required: (keyof Address)[] = ['fullName', 'phone', 'city', 'state', 'postalCode'];
    return required.filter((k) => !address[k].trim());
  }, [address]);

  /**
   * 1. create the order (server prices it) → 2. create the Razorpay order →
   * 3. pay → 4. server verifies the signature. Fulfilment itself is driven by
   * Razorpay's webhook, exactly as on the website.
   */
  /**
   * Ask the server to confirm a payment Razorpay already took. If that call
   * fails, the order itself may already show as paid (the webhook got there
   * first). Until one of the two says so, the order stays remembered as paid,
   * so no tap can create or pay another order (2026-12-18 double-charge fix).
   */
  const confirmPaid = async (orderId: string, response: Record<string, string>) => {
    setBusy(true);
    try {
      let confirmed = false;
      let reason = '';
      try {
        await api.post('/razorpay/verify-payment', { ...response, orderId });
        confirmed = true;
      } catch (err) {
        reason = (err as Error).message;
        try {
          confirmed = (await fetchOrder(orderId)).paymentStatus === 'paid';
        } catch {
          // Still offline: keep waiting, the customer can try again.
        }
      }
      if (!confirmed) {
        setUnconfirmed(true);
        setError(
          `Your payment went through, but we could not confirm it yet${reason ? ` (${reason})` : ''}. ` +
            'Do not pay again — tap “Confirm my payment” when you have signal, or check "My orders" in a minute.',
        );
        return;
      }
      setPending(null);
      setUnconfirmed(false);
      await refreshCart();
      haptic.success();
      setDone(orderId);
    } finally {
      setBusy(false);
    }
  };

  const placeOrder = async () => {
    if (busy) return;
    setError('');
    // A payment already taken but not yet confirmed: only confirm it, whatever
    // changed on this screen since. Never create or pay another order here.
    const prior = nextPayAction(getPending(), '');
    if (prior.kind === 'confirm') return confirmPaid(prior.orderId, prior.response);

    // Same rule as the server (which re-checks): house / flat no., a real
    // street and area, and a landmark.
    const streetProblem = firstAddressProblem(address);
    if (streetProblem) return setError(streetProblem);
    if (missing.length) return setError('Please fill in every delivery field.');
    if (updatesError) return setError(updatesError);
    if (!acceptedTerms) return setError('Please tick the box to accept the Terms and Privacy Policy.');
    if (!/^\d{10}$/.test(address.phone.replace(/\D/g, '').slice(-10))) {
      return setError('Enter a valid 10-digit mobile number.');
    }

    if (couponBlocked) return setError(couponError || 'This promo code cannot be used on this order. Remove it to continue.');
    // Pay only against numbers the server has confirmed for the current selection.
    if (pricing.loading) return setError('Still working out your total. Please try again in a moment.');

    // Intent only: which coupon, how many points. The server prices the order again
    // from scratch and refuses a coupon that no longer applies.
    const couponCode = offersAllowed ? cart.couponCode : null;
    const redeemKarmaPoints = offersAllowed && useKarma && pricing.settled ? quote?.karmaPointsUsed ?? 0 : 0;

    setBusy(true);
    const fingerprint = checkoutFingerprint(cart.items, address as unknown as Record<string, string>, { couponCode, redeemKarmaPoints });
    try {
      const action = nextPayAction(getPending(), fingerprint);
      if (action.kind === 'check') {
        let refused: ApiError | null = null;
        try {
          await api.post('/razorpay/create-order', { orderId: action.orderId, currency: 'INR' });
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
          refused = err;
        }
        const verdict = afterCheck(refused);
        // Being confirmed, or no answer: never risk a second charge.
        if (verdict === 'stop') throw refused;
        setPending(null);
        if (verdict === 'already-paid') {
          await refreshCart();
          throw new Error('Your earlier order is already paid — see My orders. Only place this order if you want these items as well.');
        }
      }
      let orderId = action.kind === 'reuse' ? action.orderId : null;
      if (!orderId) {
        // One key per checkout attempt: a retry after a lost response gets back
        // the order the first tap made, never a second order.
        attemptKeyRef.current = attemptKeyFor(attemptKeyRef.current, fingerprint, () => Crypto.randomUUID());
        const created = await api.postOnce<{ order?: { _id: string; totalAmount: number } }>('/orders', {
          items: cart.items.map((i) => ({ product: i.productId, quantity: i.quantity, ...(i.variantId ? { variantId: i.variantId } : {}) })),
          shippingAddress: {
            fullName: address.fullName.trim(),
            phone: address.phone.trim(),
            houseNumber: address.houseNumber.trim(),
            addressLine1: address.addressLine1.trim(),
            ...(address.landmark.trim() ? { landmark: address.landmark.trim() } : {}),
            city: address.city.trim(),
            state: address.state.trim(),
            postalCode: address.postalCode.trim(),
            country: 'India',
          },
          ...(couponCode ? { couponCode } : {}),
          ...(redeemKarmaPoints > 0 ? { redeemKarmaPoints } : {}),
          // Only ever true here: the button stays off until the box is ticked.
          acceptTerms: acceptedTerms,
          ...updatesOrderFields(updates),
        }, attemptKeyRef.current.key);

        orderId = created.order?._id ?? null;
        if (!orderId) throw new Error('We could not create your order. Please try again.');
        setPending({ orderId, fingerprint });
        // Best-effort: keep this address for next time. Never blocks or fails the order.
        if (saveThisAddress && canSaveAddress) {
          const next: SavedAddress[] = [...savedList, toSavedAddress({ ...address, isDefault: savedList.length === 0 })];
          saveAddresses(next)
            .then((list) => queryClient.setQueryData(['addresses'], list))
            .catch(() => {});
        }
      }

      let rp: { data?: { orderId: string; amount: number; keyId: string } };
      try {
        rp = await api.post('/razorpay/create-order', { orderId, currency: 'INR' });
      } catch (err) {
        const outcome = classifyCreatePaymentError(err instanceof ApiError ? err : null);
        if (outcome === 'already-paid') {
          // Paid in an earlier attempt (the webhook got there first). Never pay twice.
          setPending(null);
          await refreshCart();
          haptic.success();
          setDone(orderId);
          return;
        }
        // Expired: the next tap must create a fresh order (the server says so).
        if (outcome === 'expired') {
          setPending(null);
          attemptKeyRef.current = keyAfterRefusal(attemptKeyRef.current, outcome);
        }
        throw err;
      }
      const d = rp.data;
      if (!d?.orderId || !d?.keyId) throw new Error('Payment could not be started. Please try again.');

      setPay({
        orderId,
        html: razorpayPage({
          key: d.keyId,
          orderId: d.orderId,
          amount: d.amount,
          name: address.fullName,
          email: customer?.email ?? '',
          phone: address.phone,
        }),
      });
    } catch (err) {
      haptic.error();
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onPaymentMessage = async (raw: string) => {
    let msg: { type: string; response?: Record<string, string>; message?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const orderId = pay?.orderId;
    setPay(null);

    if (msg.type === 'cancelled') return setError('Payment was cancelled — nothing was charged. Tap “Place order and pay” to try again; we will reuse the same order.');
    if (msg.type === 'failed') return setError(msg.message || 'Payment failed. Nothing was charged — you can try again.');

    if (msg.type === 'paid' && msg.response && orderId) {
      // Remember the payment BEFORE confirming it, so a failed confirm can never
      // lead to a second order and a second charge.
      setPending(markPaid(getPending(), orderId, msg.response));
      await confirmPaid(orderId, msg.response);
    }
  };

  if (done) {
    return (
      <>
        <Stack.Screen options={{ title: 'Order placed', headerBackVisible: false }} />
        <View style={s.screen}>
          <EmptyState
            icon="checkmark-circle-outline"
            title="Thank you — your order is placed"
            body="We have emailed your confirmation. You can follow it in My orders."
            action={{
              label: 'View my orders',
              onPress: () => {
                // The orders list may be cached from before this purchase.
                queryClient.invalidateQueries({ queryKey: ['orders'] });
                router.replace('/orders');
              },
            }}
            secondary={{ label: 'Continue shopping', onPress: () => router.replace('/(tabs)') }}
          />
          <PushPrompt />
        </View>
      </>
    );
  }

  if (!cart.items.length) {
    return (
      <>
        <Stack.Screen options={{ title: 'Checkout' }} />
        <View style={s.screen}>
          {cartError ? (
            // The server did not answer: never tell the customer their cart is empty.
            <ErrorState message="We couldn't load your cart. Check your connection and try again." onRetry={() => void refreshCart()} />
          ) : (
            <EmptyState
              icon="bag-handle-outline"
              title="Your cart is empty"
              body="Browse parts and accessories for your car."
              action={{ label: 'Start shopping', onPress: () => router.replace('/(tabs)/shop') }}
            />
          )}
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Checkout' }} />
      <KeyboardPage style={s.screen} scrollRef={scrollRef} contentContainerStyle={{ padding: spacing.lg, paddingBottom: 220 }}
        footer={
          <View style={[s.bar, { paddingBottom: insets.bottom + spacing.md }]}>
            <View style={s.barRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.barLabel}>{quote ? 'Total to pay' : 'Subtotal'}</Text>
                <Text style={s.barHint}>
                  {!quote
                    ? 'Final amount confirmed on the payment screen'
                    : quote.deliveryNeedsPin
                      ? 'Delivery is added once you enter your PIN code'
                      : 'Includes GST and delivery'}
                </Text>
              </View>
              <Text style={[s.barTotal, pricing.loading && { opacity: 0.5 }]}>{quote ? rupeesExact(quote.totalAmount) : inr(cart.totalPrice)}</Text>
            </View>
            {missing.length === 0 && (!!updatesError || !acceptedTerms) && (
              <Text style={s.barMissing} accessibilityLiveRegion="polite">
                {updatesError ?? 'Tick the box to accept the Terms and Privacy Policy'}
              </Text>
            )}
            {missing.length > 0 && (
              <Text style={s.barMissing} accessibilityLiveRegion="polite">
                {missing.length === 1 ? 'Fill in 1 more delivery field to continue' : `Fill in ${missing.length} more delivery fields to continue`}
              </Text>
            )}
            <PremiumButton
              label={busy ? 'Please wait…' : unconfirmed ? 'Confirm my payment' : 'Place order and pay'}
              onPress={placeOrder}
              loading={busy}
              disabled={!unconfirmed && (missing.length > 0 || couponBlocked || !!updatesError || !acceptedTerms)}
              icon="lock-closed"
              variant="green"
              full
            />
            <View style={s.barTrust}>
              <Ionicons name="shield-checkmark-outline" size={12} color={colors.muted} />
              <Text style={s.barTrustText}>Secured by Razorpay · UPI, cards, netbanking</Text>
            </View>
          </View>
        }
      >
        {/* Where they are in the journey — purely visual. */}
        <View style={s.steps} accessibilityLabel="Step 2 of 3: delivery and payment">
          {['Cart', 'Delivery', 'Payment'].map((label, i) => (
            <View key={label} style={s.step}>
              <View style={[s.stepDot, i <= 1 && s.stepDotOn]}>
                {i === 0 ? (
                  <Ionicons name="checkmark" size={12} color={colors.white} />
                ) : (
                  <Text style={[s.stepNum, i <= 1 && { color: colors.white }]}>{i + 1}</Text>
                )}
              </View>
              <Text style={[s.stepLabel, i <= 1 && { color: colors.ink }]}>{label}</Text>
              {i < 2 && <View style={[s.stepLine, i === 0 && { backgroundColor: colors.green }]} />}
            </View>
          ))}
        </View>

        <Card>
          <View style={s.cardHead}>
            <View style={s.cardIcon}>
              <Ionicons name="location-outline" size={18} color={colors.green} />
            </View>
            <View>
              <Overline>Step 2</Overline>
              <Text style={type.h3}>Delivery address</Text>
            </View>
          </View>
          {savedList.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.savedRow} style={{ marginTop: spacing.md }}>
              {savedList.map((a, i) => {
                const on = sameAddress(addressFromSaved(a), address);
                return (
                  <Pressable
                    key={`${a.postalCode}-${i}`}
                    onPress={() => { haptic.selection(); setAddress(addressFromSaved(a)); }}
                    style={[s.savedChip, on && s.savedChipOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`Deliver to ${a.fullName}, ${a.addressLine1}, ${a.city}`}
                  >
                    <Text style={[s.savedName, on && { color: colors.green }]} numberOfLines={1}>{a.fullName}{a.isDefault ? ' · Default' : ''}</Text>
                    <Text style={s.savedLine} numberOfLines={2}>{[a.houseNumber, a.addressLine1, a.city, a.postalCode].filter(Boolean).join(', ')}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          <View style={s.fields}>
            {([
              ['fullName', 'Full name', 'e.g. Rahul Sharma'],
              ['phone', 'Mobile number', '10-digit mobile number'],
              ['houseNumber', ADDRESS_FIELD_TEXT.houseNumber.label, ADDRESS_FIELD_TEXT.houseNumber.placeholder],
              ['addressLine1', ADDRESS_FIELD_TEXT.addressLine1.label, ADDRESS_FIELD_TEXT.addressLine1.placeholder],
              ['landmark', ADDRESS_FIELD_TEXT.landmark.label, ADDRESS_FIELD_TEXT.landmark.placeholder],
              ['city', 'City', 'e.g. Kochi'],
              ['state', 'State', 'e.g. Kerala'],
              ['postalCode', 'PIN code', '6-digit PIN'],
            ] as [keyof Address, string, string][]).map(([key, label, placeholder], i, fields) => (
              <View key={key} style={key === 'city' || key === 'state' ? s.halfField : s.wholeField}>
                <Text style={s.label}>{label}</Text>
                <TextInput
                  ref={(input) => { addressInputs.current[key] = input; }}
                  value={address[key]}
                  onChangeText={set(key)}
                  onFocus={() => setFocused(key)}
                  onBlur={() => setFocused((f) => (f === key ? null : f))}
                  style={[s.input, focused === key && s.inputFocus]}
                  placeholder={placeholder}
                  placeholderTextColor={colors.steel}
                  selectionColor={colors.green}
                  keyboardType={key === 'phone' || key === 'postalCode' ? 'number-pad' : 'default'}
                  maxLength={key === 'postalCode' ? 6 : key === 'phone' ? 16 : key === 'addressLine1' ? ADDRESS_LIMITS.street : 100}
                  accessibilityLabel={label}
                  {...AUTOFILL[key]}
                  returnKeyType={i === fields.length - 1 ? 'done' : 'next'}
                  submitBehavior={i === fields.length - 1 ? 'blurAndSubmit' : 'submit'}
                  onSubmitEditing={() => { const next = fields[i + 1]; if (next) addressInputs.current[next[0]]?.focus(); }}
                />
              </View>
            ))}
          </View>
          {canSaveAddress && (
            <Tick
              on={saveThisAddress}
              onChange={setSaveThisAddress}
              label="Save this address for next time"
            />
          )}
          {/* Opens in the browser, so everything typed here stays. */}
          <Text style={{ ...type.small, color: colors.muted, marginTop: spacing.md }}>
            Do you want to become our partner?{' '}
            <Text style={{ fontFamily: font.semibold, color: colors.green }} onPress={() => Linking.openURL(PARTNERSHIP_URL).catch(() => {})} accessibilityRole="link">
              See how it works
            </Text>
          </Text>
        </Card>

        <Card style={{ marginTop: spacing.lg }}>
          <View style={s.cardHead}>
            <View style={s.cardIcon}>
              <Ionicons name="receipt-outline" size={18} color={colors.green} />
            </View>
            <View>
              <Overline>Review</Overline>
              <Text style={type.h3}>Order summary</Text>
            </View>
          </View>
          {cart.items.map((i) => (
            <View key={`${i.productId}-${i.variantId ?? 'base'}`} style={s.sumRow}>
              <Photo uri={i.image} style={s.sumImage} />
              <View style={{ flex: 1 }}>
                <Text style={s.sumName} numberOfLines={2}>{i.name}</Text>
                <Text style={s.sumQty}>{i.variantLabel ? `${i.variantLabel} · ` : ''}Qty {i.quantity}{i.quantity > 1 ? ` · ${inr(i.price)} each` : ''}</Text>
              </View>
              {(i.lineTotal !== null || i.quantity === 1) && <Text style={s.sumValue}>{inr(i.lineTotal ?? i.price)}</Text>}
            </View>
          ))}
          {offersAllowed && <PromoBox serverError={couponError} note={pricing.settled ? referralNote(quote, cart.couponCode) : null} />}
          {showKarma && karma.data && (
            <KarmaBox
              karma={karma.data}
              maxRedeemable={pricing.maxRedeemablePoints}
              used={quote?.karmaPointsUsed ?? 0}
              discount={quote?.karmaDiscount ?? 0}
              value={useKarma}
              onChange={setUseKarma}
            />
          )}
          {!offersAllowed && (
            <Text style={s.b2bNote}>Business account: you pay the regular price and get a GST invoice. Promo codes and points do not apply.</Text>
          )}

          {quote ? (
            <QuoteRows quote={quote} loading={pricing.loading} />
          ) : (
            <View style={s.sumTotal}>
              <Text style={s.sumTotalLabel}>Subtotal</Text>
              <Text style={s.sumTotalValue}>{inr(cart.totalPrice)}</Text>
            </View>
          )}
          {!!pricing.error && !quote && (
            <Pressable onPress={pricing.refetch} accessibilityRole="button" style={s.quoteRetry}>
              <Ionicons name="refresh" size={14} color={colors.green} />
              <Text style={s.quoteRetryText}>Could not load the price details. Tap to try again.</Text>
            </Pressable>
          )}
          <View style={s.secure}>
            <Ionicons name="lock-closed" size={13} color={colors.green} />
            <Text style={s.secureText}>
              Our server works out every amount, including delivery. You always pay exactly the amount Razorpay shows.
            </Text>
          </View>
        </Card>

        <Card style={{ marginTop: spacing.lg }}>
          <View style={s.cardHead}>
            <View style={s.cardIcon}>
              <Ionicons name="notifications-outline" size={18} color={colors.green} />
            </View>
            <View>
              <Overline>Stay informed</Overline>
              <Text style={type.h3}>Order updates</Text>
            </View>
          </View>
          <Tick
            on={whatsappUpdates}
            onChange={setWhatsappUpdates}
            label={`Send my order updates on WhatsApp${address.phone.trim() ? ` to ${address.phone.trim()}` : ''}`}
          />
          <Tick on={emailUpdates} onChange={setEmailUpdates} label="Send my order updates on email" />
          {emailUpdates && (
            <TextInput
              value={updatesEmail}
              onChangeText={setUpdatesEmail}
              style={[s.input, { marginTop: spacing.sm, marginBottom: 0 }]}
              placeholder="Email for order updates"
              placeholderTextColor={colors.steel}
              selectionColor={colors.green}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              maxLength={120}
              accessibilityLabel="Email for order updates"
            />
          )}
          <Text style={s.tickNote}>Order confirmation, shipping, delivery and refund updates only, no offers. Keep at least one ticked.</Text>
          {!!updatesError && <Text style={s.tickError} accessibilityLiveRegion="polite">{updatesError}</Text>}
        </Card>

        <Card style={{ marginTop: spacing.lg }}>
          <Tick
            on={acceptedTerms}
            onChange={setAcceptedTerms}
            label={
              <Text style={s.tickLabel}>
                I have read and accept the{' '}
                <Text style={s.link} onPress={() => { Linking.openURL(TERMS_URL).catch(() => {}); }} accessibilityRole="link">Terms and Conditions</Text>
                {' '}and the{' '}
                <Text style={s.link} onPress={() => { Linking.openURL(PRIVACY_URL).catch(() => {}); }} accessibilityRole="link">Privacy Policy</Text>.
              </Text>
            }
            a11yLabel="I have read and accept the Terms and Conditions and the Privacy Policy"
          />
          <Text style={s.tickNote}>
            {offersAllowed
              ? 'As an individual buyer, section 17A applies: your right to approach the Consumer Disputes Redressal Commission is unaffected, and you are not required to arbitrate.'
              : 'As a Business / Enterprise buyer, section 17B applies: disputes go to arbitration under the Arbitration and Conciliation Act, 1996, seated in Ernakulam, Kerala, and the courts there have exclusive jurisdiction.'}
          </Text>
        </Card>

        {!!error && (
          <View style={s.errorBox} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle" size={18} color={colors.red} />
            <Text style={s.error}>{error}</Text>
          </View>
        )}
      </KeyboardPage>

      {/* Razorpay runs full-screen; dismissing it cancels the payment. */}
      <Modal
        visible={!!pay}
        animationType="slide"
        // Android back button: same as closing Razorpay's own sheet — say so,
        // rather than dropping the shopper back on the form with no word.
        onRequestClose={() => onPaymentMessage(JSON.stringify({ type: 'cancelled' }))}
      >
        <View style={{ flex: 1, paddingTop: insets.top, backgroundColor: colors.bg }}>
          {pay && (
            <WebView
              originWhitelist={['*']}
              source={{ html: pay.html, baseUrl: 'https://www.autobacsindia.com' }}
              onMessage={(e) => onPaymentMessage(e.nativeEvent.data)}
              // A UPI app button (GPay, PhonePe…) opens that app; web pages stay here.
              onShouldStartLoadWithRequest={(req) => {
                const next = paymentLinkAction(req.url);
                if (next.kind === 'stay') return true;
                Linking.openURL(next.url).catch(() => {
                  setError('That payment app is not installed on this phone. Please choose another way to pay.');
                });
                return false;
              }}
              javaScriptEnabled
              domStorageEnabled
              startInLoadingState
            />
          )}
        </View>
      </Modal>
    </>
  );
}

/** A tick box row (website checkboxes). The whole row toggles. */
function Tick({ on, onChange, label, a11yLabel }: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: React.ReactNode;
  a11yLabel?: string;
}) {
  return (
    <Pressable
      onPress={() => { haptic.selection(); onChange(!on); }}
      style={s.tickRow}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={a11yLabel ?? (typeof label === 'string' ? label : undefined)}
      hitSlop={6}
    >
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.steel} />
      {typeof label === 'string' ? <Text style={s.tickLabel}>{label}</Text> : <View style={{ flex: 1 }}>{label}</View>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  tickRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginTop: spacing.md },
  tickLabel: { flex: 1, fontFamily: font.medium, fontSize: fs(13.5), lineHeight: fs(19), color: colors.ink },
  tickNote: { ...type.caption, color: colors.muted, marginTop: spacing.sm },
  tickError: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.red, marginTop: spacing.sm },
  link: { color: colors.green, textDecorationLine: 'underline', fontFamily: font.semibold },
  savedRow: { gap: spacing.sm },
  savedChip: {
    width: 200, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
  },
  savedChipOn: { borderColor: colors.green, backgroundColor: colors.greenFaint },
  savedName: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink },
  savedLine: { ...type.caption, color: colors.muted, marginTop: 2 },
  screen: { flex: 1, backgroundColor: colors.bg },

  steps: { flexDirection: 'row', marginBottom: spacing.lg, paddingHorizontal: spacing.xs },
  step: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepDot: {
    width: 22, height: 22, borderRadius: 11, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.chrome,
    alignItems: 'center', justifyContent: 'center',
  },
  stepDotOn: { backgroundColor: colors.green, borderColor: colors.green },
  stepNum: { fontFamily: font.bold, fontSize: fs(11), color: colors.muted },
  stepLabel: { fontFamily: font.semibold, fontSize: fs(12), color: colors.muted },
  stepLine: { flex: 1, height: 2, borderRadius: 1, backgroundColor: colors.line, marginHorizontal: 4 },

  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cardIcon: {
    width: 38, height: 38, borderRadius: radius.md, backgroundColor: colors.greenSoft,
    alignItems: 'center', justifyContent: 'center',
  },

  fields: { marginTop: spacing.lg, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  // Two of these plus the gap fit one line, so City and State share a line on every width.
  wholeField: { width: '100%' },
  halfField: { flexBasis: '45%', flexGrow: 1 },
  label: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.ink2, marginBottom: 6 },
  input: {
    backgroundColor: colors.page, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
    paddingHorizontal: spacing.md, height: 46, fontFamily: font.regular, fontSize: fs(15),
    color: colors.ink, marginBottom: spacing.md,
  },
  inputFocus: { backgroundColor: colors.card, borderColor: colors.green, borderWidth: 1.5 },

  sumRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  sumImage: { width: 48, height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line },
  sumName: { fontFamily: font.medium, fontSize: fs(13.5), lineHeight: fs(18), color: colors.ink },
  sumQty: { ...type.caption, color: colors.muted },
  sumValue: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  sumTotal: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.lg,
    paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.line,
  },
  sumTotalLabel: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  sumTotalValue: { fontFamily: font.heading, fontSize: fs(18), color: colors.ink },
  secure: {
    flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.md,
    padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.greenFaint,
  },
  secureText: { ...type.caption, color: colors.ink2, flex: 1 },
  b2bNote: { ...type.caption, color: colors.muted, marginTop: spacing.lg },
  quoteRetry: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  quoteRetryText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.green, flex: 1 },

  errorBox: {
    flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.lg,
    padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.redSoft,
  },
  error: { fontFamily: font.medium, fontSize: fs(13), color: colors.red, lineHeight: fs(19), flex: 1 },

  bar: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md, ...elevation.e3,
  },
  barRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  barLabel: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink2 },
  barTotal: { fontFamily: font.extrabold, fontSize: fs(20), color: colors.ink },
  barHint: { ...type.caption, color: colors.muted },
  barMissing: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.ink2, textAlign: 'center' },
  barTrust: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  barTrustText: { ...type.tiny, color: colors.muted },
});
