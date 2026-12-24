'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { safeLocal } from '@/lib/safeStorage';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { LogIn } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import apiClient from '@/lib/api';
import {
  trackBeginCheckout, trackPurchase, trackViewCart, trackCheckoutStep,
  trackAddPaymentInfo, trackCheckoutAbandoned,
} from '@/lib/analytics';
import { trackGoogleBeginCheckout } from '@/lib/googleAdsEvents';
import orderService from '@/lib/services/orderService';
import { API_ENDPOINTS, PAYMENT_METHODS, UNBOXING_VIDEO_NOTE } from '@/lib/constants';
import {
  PAYMENT_CHOICES,
  PAYMENT_CHOICE_LABELS,
  isPaymentChoice,
  paymentMethodForChoice,
  razorpayStartMethodForChoice,
  type PaymentChoice,
  type RazorpayStartMethod,
} from '@/lib/paymentChoices';
import { streetLines, isAddressComplete, savedAddressStreet, ADDRESS_FIELD_TEXT, ADDRESS_LIMITS } from '@/lib/deliveryAddress';
import { isValidPinCode } from '@/lib/utils';
import { validateCheckoutAddress, firstAddressError, type AddressErrors, type AddressField } from '@/lib/checkout/addressValidation';
import { BUYER_TYPES, checkGstin, normalizeGstin, type BuyerType } from '@/lib/legal/buyerTypes';
import { enterpriseBlockError } from '@/lib/legal/checkoutBuyer';
import { LEGAL_LINKS } from '@/lib/constants';
import { CURRENT_TERMS_VERSION } from '@/lib/legal/legalVersions';
import { Check, CreditCard, MapPin, Package, Loader2, Plus, Trash2, AlertTriangle } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useRazorpay } from '@/hooks/useRazorpay';
import { isPaymentOpenFailure } from '@/lib/paymentOpenFailure';
import PaymentNotOpenedCard from '@/components/checkout/PaymentNotOpenedCard';
import { httpStatusOf, reportClientError } from '@/lib/reportClientError';
import { useStepScroll } from '@/hooks/useStepScroll';
import PaymentMethodSelector from '@/components/checkout/PaymentMethodSelector';
import CheckoutErrorBoundary from '@/components/checkout/CheckoutErrorBoundary';
import CheckoutSummary from '@/components/checkout/CheckoutSummary';
import DeliveryFeeBreakdown from '@/components/checkout/DeliveryFeeBreakdown';
import { useDeliveryFeeOffer, useDeliveryPin } from '@/hooks/useDeliveryFeeOffer';
import { useCheckoutQuote, type CheckoutQuote } from '@/hooks/useCheckoutQuote';
import { findFestivalOfferLine } from '@/lib/festival/festivalOfferQuote';
import { resolveLinePrice } from '@/lib/checkout/quoteLines';
import { orderAttemptFingerprint, orderAttemptKeyFor, type AttemptKey } from '@/lib/checkout/orderAttemptKey';
import PriceChangeNotice from '@/components/checkout/PriceChangeNotice';
import FestivalOfferTag from '@/components/festival/FestivalOfferTag';
import { useFestivalOfferLabel } from '@/components/festival/FestivalThemeContext';
import { saleEventName } from '@/lib/festival/themes';
import { formatRupees } from '@/lib/formatRupees';
import EnhancedImage from '@/components/layout/EnhancedImage';
import { firstImageUrl } from '@/lib/firstImageUrl';
import CheckoutDeliveryNote from '@/components/checkout/CheckoutDeliveryNote';
import CheckoutDeliveryEstimate from '@/components/checkout/CheckoutDeliveryEstimate';
import PromoCodeBox from '@/components/checkout/PromoCodeBox';
import { couponRefusal } from '@/lib/checkout/couponRefusal';
import { usePendingCouponAutoApply } from '@/hooks/usePendingCouponAutoApply';
import ChristmasPageBand from '@/components/festival/ChristmasPageBand';

type CheckoutStep = 'cart' | 'address' | 'payment' | 'review' | 'confirmation';

interface ServerValidation {
  subtotal: number;
  /** Subtotal minus the GST inside it — what the "Subtotal" row prints. */
  subtotalBeforeTax?: number;
  tax: number;
  total: number;
  items: Array<{ productId: string; variantId?: string | null; name: string; quantity: number; unitPrice: number; lineTotal: number }>;
}

interface Address {
  fullName: string;
  /** House name / flat / building no. (lib/deliveryAddress.ts) */
  houseNumber: string;
  /** Street / Area — sent as addressLine1 */
  street: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  isDefault?: boolean;
}

interface SavedAddress {
  fullName: string;
  /** Absent on addresses saved before the house-number rule. */
  houseNumber?: string;
  addressLine1: string;
  addressLine2?: string;
  landmark?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  isDefault?: boolean;
}

/** A saved address as the form's fields. Old two-line addresses keep both lines (lib/deliveryAddress.ts). */
const fromSaved = (addr: SavedAddress): Address => {
  const { houseNumber, addressLine1, landmark } = savedAddressStreet(addr);
  return {
    fullName: addr.fullName,
    houseNumber,
    street: addressLine1,
    landmark,
    city: addr.city, state: addr.state, postalCode: addr.postalCode, country: addr.country, phone: addr.phone,
  };
};

const UPDATES_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NO_UPDATES_CHANNEL = 'Choose WhatsApp or email (or both) for your order updates.';
const BAD_UPDATES_EMAIL = 'Enter a valid email address for your order updates.';

/** Review step, beside the address and on a blocked pay button. */
const PIN_MISSING_AT_PAY = 'Your delivery address needs a valid 6-digit PIN code before you can pay.';

const EMPTY_ADDRESS: Omit<Address, 'fullName'> = {
  houseNumber: '', street: '', landmark: '', city: '', state: '', postalCode: '', country: 'India', phone: '',
};

/** Red "*" after a required field's label (owner, 2026-12-17). */
const REQUIRED_STAR = " after:ml-0.5 after:text-red-600 after:content-['*']";

/** A labelled delivery-address box that turns red with its own message. */
function AddressInput({ field, label, value, error, className, onChange, type = 'text', placeholder, inputMode, maxLength, autoComplete, required = false }: {
  field: AddressField;
  label: string;
  value: string;
  error?: string;
  className: string;
  onChange: (field: AddressField, value: string) => void;
  type?: 'text' | 'tel';
  placeholder?: string;
  inputMode?: 'numeric' | 'tel';
  maxLength?: number;
  autoComplete?: string;
  /** Shows a red star; the check itself is validateCheckoutAddress (and the server). */
  required?: boolean;
}) {
  const id = `checkout-${field}`;
  const errorId = `${id}-error`;
  return (
    <div>
      {/* The star is CSS, so the field's spoken name stays "Full name"; aria-required says it. */}
      <label htmlFor={id} className={`mb-1 block text-xs font-display font-semibold text-ink/70${required ? REQUIRED_STAR : ''}`}>{label}</label>
      <input
        id={id}
        aria-required={required || undefined}
        name={field}
        type={type}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete={autoComplete}
        onChange={(e) => onChange(field, e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`${className}${error ? ' !border-red-500' : ''}`}
      />
      {error && <p id={errorId} role="alert" className="mt-1 text-xs font-display text-red-600">{error}</p>}
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <CheckoutErrorBoundary feature="checkout">
      <CheckoutPageContent />
    </CheckoutErrorBoundary>
  );
}

function CheckoutPageContent() {
  // How the extra festival price offer is named (Diwali / Black Friday). Words only.
  const offerLabel = useFestivalOfferLabel();
  const router = useRouter();
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const { cart, clearCart, isLoading: cartLoading, refreshCart, applyCoupon } = useCart();
  // "Buy now" skips the cart page, so the card-QR code (HILUX5000) must be applied here too.
  usePendingCouponAutoApply(cart, isAuthenticated, applyCoupon);
  const [currentStep, setCurrentStep] = useState<CheckoutStep>('cart');
  // Each step change scrolls back to the stepper and focuses the new step's heading.
  const { containerRef: stepTopRef, headingRef: stepHeadingRef } = useStepScroll(currentStep);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [stockValidationErrors, setStockValidationErrors] = useState<any[]>([]);
  const [serverValidation, setServerValidation] = useState<ServerValidation | null>(null);
  const [priceConfirmationPending, setPriceConfirmationPending] = useState(false);
  // The order this checkout created and is now paying. Set the moment POST /orders
  // succeeds: from then on the server-side cart is empty and the only thing left to
  // do is pay THIS order — never place another.
  const placedPaymentRef = useRef<{
    orderId: string;
    amount: number;
    details: { name: string; email: string; phone: string };
    displayOptions: { startMethod?: RazorpayStartMethod };
  } | null>(null);
  // Idempotency-Key for POST /orders: one per checkout attempt, kept while the cart,
  // address and pricing stay the same, so a retry after a lost reply gets back the
  // order the first click made instead of a hidden second one (lib/checkout/orderAttemptKey).
  const orderAttemptRef = useRef<AttemptKey | null>(null);
  // Set when that order's payment window failed to open (see lib/paymentOpenFailure).
  const [paymentNotOpened, setPaymentNotOpened] = useState<{ message: string; retryable: boolean } | null>(null);
  // Coupon + karma selections and the server-computed breakdown (display + intent;
  // the order total is recomputed authoritatively server-side at creation).
  const [pricing, setPricing] = useState<{ couponCode?: string; redeemKarmaPoints: number; quote: CheckoutQuote | null }>({
    redeemKarmaPoints: 0,
    quote: null,
  });

  const isGuest = !authLoading && !isAuthenticated;

  /*
    The REVIEW step's totals, from the server.

    They used to be worked out in the browser — `cart.total / 1.18` for the subtotal and
    the remainder for tax — which is the one thing this codebase does not allow money to
    do. It also meant the step knew nothing about the coupon sitting on the cart, so a
    shopper who had just been shown a ₹9,312 discount reached checkout and saw the full
    price again. The number was not merely stale; it was invented.

    Seeded from `cart.couponCode`, the same field CheckoutSummary reads on the final step,
    so the two steps cannot disagree about what is being charged.
  */
  const reviewItems = useMemo(
    () => (cart?.items || []).map((i: any) => ({
      product: i.product._id,
      quantity: i.quantity,
      // Required for variable products — the server prices the SELECTED variant and
      // rejects a line without one.
      variantId: i.variantId ?? null,
    })),
    [cart?.items],
  );
  // "Apply Black Friday offer" intent, shared with the cart page and the final summary.
  // The server decides whether it applies; this never changes a price on its own.
  // PIN typed on the cart (or here); the final step prices from the address's own PIN.
  const [deliveryPin, setDeliveryPin] = useDeliveryPin();
  // Auto-applied once a PIN is known while the offer is live (see useDeliveryFeeOffer).
  const [offerRequested, setOfferRequested] = useDeliveryFeeOffer(deliveryPin);
  const { quote: reviewQuote, quotedCouponCode: reviewCouponCode, loading: reviewQuoteLoading } = useCheckoutQuote(
    reviewItems,
    cart?.couponCode || undefined,
    0,
    { applyDeliveryFeeOffer: offerRequested, deliveryPin },
  );

  // ── Analytics funnel (ADR-005) ──────────────────────────────────────────────
  const beganCheckoutRef = useRef(false);
  const purchasedRef = useRef(false);
  const lastCartTotalRef = useRef(0);
  const lastItemCountRef = useRef(0);
  const lastStepRef = useRef<CheckoutStep>('cart');
  /*
    Promotional attribution for the `purchase` event, held in a ref for the same reason
    the totals above are: `purchase` fires AFTER the cart has been cleared and, on the
    Razorpay path, while the router is already navigating away. Reading the live quote at
    that moment yields nulls, and the event would report every campaign sale as organic.

    Sourced from `pricing.quote` — the SERVER's breakdown — not from the coupon box, so
    what is reported is what the server actually applied. A code the shopper typed but
    which was rejected must never show up as an attributed sale.
  */
  const lastAttributionRef = useRef<{
    couponCode: string | null; campaignSlug: string | null; discount: number;
  }>({ couponCode: null, campaignSlug: null, discount: 0 });
  useEffect(() => {
    if (cart?.total) lastCartTotalRef.current = cart.total;
    if (cart?.items?.length) lastItemCountRef.current = cart.items.length;
  }, [cart?.total, cart?.items?.length]);
  useEffect(() => {
    const q = pricing.quote;
    if (!q) return;
    lastAttributionRef.current = {
      couponCode: q.appliedCoupon?.code ?? null,
      campaignSlug: q.appliedCampaign?.slug ?? null,
      discount: q.couponDiscount ?? 0,
    };
  }, [pricing.quote]);
  // begin_checkout + view_cart — once, when the checkout loads with items.
  useEffect(() => {
    if (!beganCheckoutRef.current && cart && cart.items.length > 0) {
      beganCheckoutRef.current = true;
      trackViewCart({ value: cart.total, itemCount: cart.items.length });
      trackBeginCheckout({ value: cart.total, itemCount: cart.items.length });
      // Google Ads mid-funnel signal. Catalogue ids come from the cart API
      // (`metaContentId`) and match the Merchant Center feed, so this event can
      // feed dynamic remarketing rather than only bidding.
      trackGoogleBeginCheckout(
        cart.total,
        (cart.items || []).map((it: any) => ({
          contentId: it.metaContentId,
          price: it.price,
          quantity: it.quantity,
        }))
      );
    }
  }, [cart?.items?.length]);
  // checkout_step — each step the shopper reaches (step-by-step drop-off).
  useEffect(() => {
    lastStepRef.current = currentStep;
    if (currentStep !== 'confirmation') {
      trackCheckoutStep({ step: currentStep, value: lastCartTotalRef.current, itemCount: lastItemCountRef.current });
    }
  }, [currentStep]);
  // purchase — once, when the order reaches the confirmation step.
  useEffect(() => {
    if (currentStep === 'confirmation' && orderId) {
      purchasedRef.current = true;
      trackPurchase({
        orderId,
        value: lastCartTotalRef.current,
        itemCount: lastItemCountRef.current,
        ...lastAttributionRef.current,
      });
    }
  }, [currentStep, orderId]);
  // checkout_abandoned — left the flow (navigated away or closed tab) without buying.
  useEffect(() => {
    const fireAbandon = () => {
      if (beganCheckoutRef.current && !purchasedRef.current) {
        purchasedRef.current = true; // guard against double-fire (pagehide + unmount)
        trackCheckoutAbandoned({
          lastStep: lastStepRef.current,
          value: lastCartTotalRef.current,
          itemCount: lastItemCountRef.current,
        });
      }
    };
    window.addEventListener('pagehide', fireAbandon);
    return () => {
      window.removeEventListener('pagehide', fireAbandon);
      fireAbandon();
    };
  }, []);
  const [guestEmail, setGuestEmail] = useState('');
  const [guestPhone, setGuestPhone] = useState('');

  const { processPayment, isProcessing: isRazorpayProcessing } = useRazorpay({
    onSuccess: async (orderId) => {
      // We now redirect to the dedicated confirmation page (which fires the
      // Google Ads conversion) instead of rendering the inline 'confirmation'
      // step. Fire the PostHog purchase here so we don't lose the event that
      // previously rode on that step, and flip purchasedRef so the pagehide/
      // unmount 'checkout_abandoned' guard doesn't misfire on the navigation.
      purchasedRef.current = true;
      trackPurchase({
        orderId,
        value: lastCartTotalRef.current,
        itemCount: lastItemCountRef.current,
        ...lastAttributionRef.current,
      });
      await clearCart();
      router.push(`/order/${orderId}/success`);
    },
    onFailure: (error) => {
      if (isPaymentOpenFailure(error)) {
        setPaymentNotOpened({ message: error.message, retryable: error.retryable });
        return;
      }
      if (error.message !== 'Payment cancelled') console.error('Payment failed:', error);
    }
  });

  const [address, setAddress] = useState<Address>({
    fullName: '', ...EMPTY_ADDRESS,
  });

  // ── Buyer category + legal acceptance ───────────────────────────────────────
  // `buyerType` decides which half of /terms §17 governs the sale: individual →
  // §17A (consumer courts + the CDRC route preserved), enterprise → §17B
  // (arbitration seated in Ernakulam). The server re-derives all of this from a
  // validated GSTIN — nothing here is trusted — but the UI must not let someone
  // wander into the arbitration track without seeing that they are doing so.
  const [buyerType, setBuyerType] = useState<BuyerType>(BUYER_TYPES.INDIVIDUAL);
  const [business, setBusiness] = useState({
    legalName: '', gstin: '',
    billingLine1: '', billingLine2: '', billingCity: '', billingPostalCode: '',
  });
  const [billingSameAsShipping, setBillingSameAsShipping] = useState(true);
  /** Whether the account has saved business details, so we can offer them without preselecting. */
  const [hasSavedBusiness, setHasSavedBusiness] = useState(false);
  // Unticked by default and never persisted: consent has to be given for THIS
  // order, so a remembered checkbox would defeat the point of recording it.
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  // "Order updates on WhatsApp" — ticked by default (owner decision, 2026-11), clearly
  // labelled with the number, and the customer can untick it. Order updates only,
  // never offers. Saved on the order as the consent record; the server sends nothing
  // to an order without an explicit `true`.
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  /*
    Email order updates (owner, pilot order 2026-12-17): the address is prefilled with
    the login email and the customer may type another; "Send order updates on email"
    is ticked by default and can be unticked. At least one of the two ticks must stay
    on. The server re-checks both (utils/orderUpdatesEmail.js) and every order email
    goes where this says.
  */
  const [updatesEmail, setUpdatesEmail] = useState('');
  const updatesEmailTouched = useRef(false);
  const [emailOptIn, setEmailOptIn] = useState(true);
  useEffect(() => {
    if (!updatesEmailTouched.current && user?.email) setUpdatesEmail(user.email);
  }, [user?.email]);
  const updatesEmailValid = UPDATES_EMAIL_RE.test(updatesEmail.trim());
  const updatesChannelError = !whatsappOptIn && !emailOptIn
    ? NO_UPDATES_CHANNEL
    : emailOptIn && !updatesEmailValid ? BAD_UPDATES_EMAIL : null;

  /*
    A BUSINESS (B2B) ACCOUNT (owner 2026-11-30): every order is a business order,
    so the type is locked to Business and its saved GST details prefill the form.
    The server enforces this anyway (a business account's order is always
    enterprise, and gets no offers); this keeps the screen honest about it.
  */
  const isBusinessAccount = !isGuest && user?.accountType === BUYER_TYPES.ENTERPRISE;
  useEffect(() => {
    if (isBusinessAccount) setBuyerType(BUYER_TYPES.ENTERPRISE);
  }, [isBusinessAccount]);

  const gstinCheck = useMemo(() => checkGstin(business.gstin), [business.gstin]);
  const isEnterprise = isBusinessAccount || buyerType === BUYER_TYPES.ENTERPRISE;

  // What the shopper picked (pay in full vs EMI). The ORDER always records the method
  // derived from it — 'razorpay' — so this choice can only change how the Razorpay window
  // opens, never what is charged or how it is verified.
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>(PAYMENT_CHOICES.RAZORPAY);
  const paymentMethod = paymentMethodForChoice(paymentChoice);
  // A coupon took the server's total to exactly ₹0: nothing to pay, so no payment
  // window opens. The server re-checks all of it and confirms the order itself.
  const freeWithCoupon = pricing.quote?.totalAmount === 0 && Boolean(pricing.couponCode);
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [shouldSaveAddress, setShouldSaveAddress] = useState(false);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [selectedAddressIndex, setSelectedAddressIndex] = useState<number | null>(null);
  // Which saved address the form is completing (an old one with no house no.).
  const [completingIndex, setCompletingIndex] = useState<number | null>(null);
  // Per-field messages from the last "Continue to Payment"; a box clears as it is edited.
  const [addressErrors, setAddressErrors] = useState<AddressErrors>({});

  /*
    PIN code locked on a new address (owner, pilot order 2026-12-17). The customer
    already gave the PIN on the first step and was quoted delivery fees for it, so
    the form shows that PIN read-only with a "Change" link back to the fee step —
    a fee quoted for one area can't quietly ride along to another. Money stays
    safe either way: the Review step and the server price from the address's PIN.
    Completing an old saved address keeps its own PIN editable.
  */
  const lockedPin = showAddressForm && completingIndex === null && isValidPinCode(deliveryPin) ? deliveryPin : null;
  useEffect(() => {
    if (!lockedPin) return;
    const place = reviewQuote?.deliveryFees?.pin === lockedPin ? reviewQuote.deliveryFees.place : null;
    setAddress((prev) => {
      const city = prev.city.trim() || place?.district || '';
      const state = prev.state.trim() || place?.state || '';
      if (prev.postalCode === lockedPin && city === prev.city && state === prev.state) return prev;
      return { ...prev, postalCode: lockedPin, city, state };
    });
  }, [lockedPin, reviewQuote?.deliveryFees?.pin, reviewQuote?.deliveryFees?.place]);

  useEffect(() => {
    const validateCartStock = async () => {
      if (!cart || cart.items.length === 0) return;
      try {
        const response: any = await apiClient.post(API_ENDPOINTS.CART_VALIDATE_CHECKOUT, {});
        if (!response.isValid) {
          setStockValidationErrors(response.validationErrors || []);
          (response.validationErrors || []).forEach((error: any) => {
            toast.error(error.message, { icon: '⚠️', duration: 5000 });
          });
          await refreshCart();
        } else {
          setStockValidationErrors([]);
        }
      } catch (error) {
        setStockValidationErrors([{ message: 'Unable to validate stock availability' }]);
      }
    };
    if (currentStep === 'cart' && cart && cart.items.length > 0) validateCartStock();
  }, [currentStep, cart?.items?.length]);

  useEffect(() => {
    const fetchProfile = async () => {
      if (isAuthenticated) {
        try {
          const response = await apiClient.get('/profile') as any;

          // Saved enterprise details. Read from THIS response, not from the auth
          // context: AuthContext's user comes from GET /auth/me, which returns a
          // fixed whitelist (id/email/name/role/isVerified/avatar/sessionVersion)
          // and has never carried businessProfile — prefilling from there would
          // silently never fire. `/profile` returns the full user document.
          const savedBusiness = response?.user?.businessProfile;
          if (savedBusiness?.gstin) {
            /*
              ⚠️ PREFILL THE FIELDS, NEVER PRESELECT THE TYPE.

              This used to also set buyerType = ENTERPRISE, so once a customer had
              ever bought for their business, every later checkout defaulted into
              the enterprise track — and §17B is arbitration in Ernakulam with the
              consumer-forum route waived. A personal purchase by someone who
              happens to own a company must not silently become a commercial one.

              The same reasoning as trackForBuyerType on the server: when in
              doubt, fail towards the weaker waiver. The details are still here
              the moment they pick Business.
            */
            setBusiness({
              legalName: savedBusiness.legalName || '',
              gstin: savedBusiness.gstin || '',
              billingLine1: savedBusiness.billingAddress?.addressLine1 || '',
              billingLine2: savedBusiness.billingAddress?.addressLine2 || '',
              billingCity: savedBusiness.billingAddress?.city || '',
              billingPostalCode: savedBusiness.billingAddress?.postalCode || '',
            });
            // The saved billing address is its own address, so don't silently
            // mirror the shipping one over it.
            setBillingSameAsShipping(false);
            setHasSavedBusiness(true);
          }

          if (response.success && response.user && response.user.addresses) {
            setSavedAddresses(response.user.addresses);
            if (response.user.addresses.length === 0) {
              setShowAddressForm(true);
              if (user?.name) setAddress(prev => ({ ...prev, fullName: user.name }));
            } else {
              const defaultIndex = response.user.addresses.findIndex((a: any) => a.isDefault);
              if (defaultIndex !== -1) {
                setSelectedAddressIndex(defaultIndex);
                const addr = response.user.addresses[defaultIndex];
                setAddress(fromSaved(addr));
              }
            }
          } else {
            setShowAddressForm(true);
            if (user?.name) setAddress(prev => ({ ...prev, fullName: user.name }));
          }
        } catch (error) {
          setShowAddressForm(true);
        }
      } else {
        setShowAddressForm(true);
      }
    };
    fetchProfile();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!authLoading && !cartLoading) {
      // Guard against bouncing to /cart once a purchase has completed: the
      // success handlers call clearCart() (emptying the cart) *before* navigating
      // to the order-success / confirmation page. Without this ref check that
      // empty-cart transition would race and clobber the redirect, dropping the
      // shopper on /cart — and the success page's PurchaseTracker (Google Ads /
      // Meta conversions) would never mount. purchasedRef is set synchronously
      // before clearCart() in both payment paths, so it's already true here.
      // Same for an order that is placed but not yet paid: its cart is empty on the
      // server by design, and the Review step is where its retry lives.
      if (!purchasedRef.current && !placedPaymentRef.current && (!cart || cart.items?.length === 0)) router.push('/cart');
    }
  }, [cart, router, authLoading, cartLoading]);

  // Edits clear that box's message; the rest stay until the next submit.
  const onAddressChange = (field: AddressField, value: string) => {
    setAddress((prev) => ({ ...prev, [field]: value }));
    setAddressErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  const handleAddressSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Runs BEFORE the saved-address early return below. Placing it after meant a
    // returning customer — most repeat B2B buyers — skipped these checks
    // entirely and only met them as a server 400 at Place Order.
    const buyerError = enterpriseBlockError({
      isEnterprise,
      legalName: business.legalName,
      gstin: business.gstin,
      billingSameAsShipping,
      billing: { line1: business.billingLine1, city: business.billingCity, postalCode: business.billingPostalCode },
      shipping: { line1: address.street, city: address.city, state: address.state, postalCode: address.postalCode },
    });
    if (buyerError) { toast.error(buyerError); return; }

    // Same checks as the server (middleware/validators/order.js), field by field,
    // so the wrong box turns red instead of the order failing at "Place order".
    const errors = validateCheckoutAddress(address);
    setAddressErrors(errors);
    const firstError = firstAddressError(errors);
    if (firstError) {
      // A saved address from before these checks (e.g. PIN "12") opens in the
      // form, filled in, so the customer can correct it.
      // An old saved address without a house number / with a one-word street:
      // remember which one, so saving the completed form REPLACES it.
      if (!showAddressForm) {
        setShowAddressForm(true);
        setCompletingIndex(selectedAddressIndex);
        toast.error('Please complete this saved address — add the house name or flat number, street and area, and a nearby landmark so the courier can find you.');
        return;
      }
      toast.error(firstError);
      return;
    }
    // A saved address in another PIN: the first step's fee quote follows it.
    if (address.postalCode !== deliveryPin) setDeliveryPin(address.postalCode);
    if (!showAddressForm && selectedAddressIndex !== null) { setCurrentStep('payment'); return; }
    if ((shouldSaveAddress || completingIndex !== null) && isAuthenticated) {
      try {
        const completing = completingIndex !== null && savedAddresses[completingIndex] ? completingIndex : null;
        const newAddress: SavedAddress = {
          fullName: address.fullName, houseNumber: address.houseNumber.trim(), addressLine1: address.street,
          ...(address.landmark.trim() && { landmark: address.landmark.trim() }),
          city: address.city, state: address.state, postalCode: address.postalCode, country: address.country, phone: address.phone,
          isDefault: completing !== null ? Boolean(savedAddresses[completing].isDefault) : savedAddresses.length === 0,
        };
        // Completing an old saved address replaces it instead of adding a copy.
        const updatedAddresses = completing !== null
          ? savedAddresses.map((a, i) => (i === completing ? newAddress : a))
          : [...savedAddresses, newAddress];
        await apiClient.put('/profile', { name: user?.name, email: user?.email, addresses: updatedAddresses });
        setSavedAddresses(updatedAddresses);
        toast.success('Address saved to profile');
      } catch (error) {
        console.error('Failed to save address', error);
      }
    }
    setCurrentStep('payment');
  };

  // The delivery PIN code is mandatory to pay (owner, 2026-12-08). The address step
  // already checks it; this is what the pay buttons themselves hang on, so no path
  // to the review step can pay without one.
  const hasValidPin = isValidPinCode(address.postalCode);

  // Step 1: validate prices server-side, then either proceed or pause for confirmation.
  // Pays the order this checkout already created. The amount is only the window's
  // display hint — create-order charges the order's stored total.
  const retryPlacedPayment = async () => {
    const placed = placedPaymentRef.current;
    if (!placed) return;
    await processPayment(placed.orderId, placed.amount, placed.details, placed.displayOptions);
  };

  const handlePlaceOrder = async () => {
    if (!hasValidPin) {
      toast.error(PIN_MISSING_AT_PAY);
      return;
    }
    if (isGuest && !guestEmail && !guestPhone) {
      toast.error('Please enter email or phone number for guest checkout');
      return;
    }
    // Early exit for a clearer message before any network call. NOT the only
    // gate — the price-change "Confirm & Pay" button calls
    // placeOrderWithValidation directly and never comes through here, so the
    // authoritative client-side check lives there.
    if (!acceptedTerms) {
      toast.error('Please accept the Terms and Conditions to place your order');
      return;
    }
    if (updatesChannelError) {
      toast.error(updatesChannelError);
      return;
    }
    setLoading(true);
    setPriceConfirmationPending(false);
    try {
      const validation = await apiClient.get(API_ENDPOINTS.CART_VALIDATE) as any;

      if (!validation.success) {
        toast.error('Unable to validate cart. Please try again.');
        return;
      }

      if (!validation.isValid) {
        setStockValidationErrors(validation.stockErrors || []);
        await refreshCart();
        setCurrentStep('cart');
        toast.error('Some items have changed. Please review your cart before proceeding.');
        return;
      }

      const validated: ServerValidation = {
        subtotal: validation.subtotal,
        subtotalBeforeTax: validation.subtotalBeforeTax,
        tax: validation.tax,
        total: validation.total,
        items: validation.items,
      };

      // Detect price drift: compare server subtotal vs CartContext's pre-tax total.
      // Tolerance of ₹0.50 absorbs floating-point rounding in older cart documents.
      const clientSubtotal = cart?.total || 0;
      const priceDrifted = Math.abs(validated.subtotal - clientSubtotal) > 0.5;

      if (priceDrifted) {
        setServerValidation(validated);
        setPriceConfirmationPending(true);
        return; // Pause — UI will render the confirmation banner
      }

      setServerValidation(validated);
      await placeOrderWithValidation(validated);
    } catch (err: any) {
      toast.error(err.message || 'Failed to validate cart');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: place the order using server-validated prices.
  // Called directly when prices are unchanged, or after the user confirms a price change.
  const placeOrderWithValidation = async (validated: ServerValidation) => {
    // THE funnel — both the ordinary Place Order button and the price-change
    // "Confirm & Pay" button reach the API through here, so this is where the
    // acceptance gate has to be for neither to bypass it. (The server rejects an
    // unaccepted order anyway; this keeps the buyer from a pointless round-trip.)
    if (!acceptedTerms) {
      toast.error('Please accept the Terms and Conditions to place your order');
      return;
    }
    // Same funnel, same reason: no order (and so no payment) without a valid
    // delivery PIN code. The buttons are disabled too; the server is the authority.
    if (!hasValidPin) {
      toast.error(PIN_MISSING_AT_PAY);
      return;
    }
    if (updatesChannelError) {
      toast.error(updatesChannelError);
      return;
    }
    setLoading(true);
    setPriceConfirmationPending(false);
    try {
      const orderData = {
        ...(isGuest && { email: guestEmail, phone: guestPhone }),
        // Buyer category + GSTIN. The server re-validates every field and
        // DERIVES the billing state from the GSTIN itself, so no state is sent:
        // GST registration is per state, and a typed one could only disagree.
        buyer: isEnterprise
          ? {
              type: BUYER_TYPES.ENTERPRISE,
              legalName: business.legalName.trim(),
              gstin: normalizeGstin(business.gstin),
              billingAddress: billingSameAsShipping
                ? {
                    // A bill-to has no house-number field: fold it into line 1.
                    addressLine1: [address.houseNumber.trim(), address.street.trim()].filter(Boolean).join(', '),
                    city: address.city,
                    postalCode: address.postalCode,
                    phone: address.phone,
                  }
                : {
                    addressLine1: business.billingLine1.trim(),
                    addressLine2: business.billingLine2.trim(),
                    city: business.billingCity.trim(),
                    postalCode: business.billingPostalCode.trim(),
                    phone: address.phone,
                  },
            }
          : { type: BUYER_TYPES.INDIVIDUAL },
        // The version is NOT sent — the server stamps its own. This only says
        // that the box was ticked.
        acceptTerms: acceptedTerms,
        whatsappOptIn,
        emailUpdatesOptIn: emailOptIn,
        ...(emailOptIn && { updatesEmail: updatesEmail.trim() }),
        shippingAddress: {
          fullName: address.fullName,
          houseNumber: address.houseNumber, addressLine1: address.street,
          ...(address.landmark.trim() && { landmark: address.landmark }),
          city: address.city, state: address.state, postalCode: address.postalCode,
          country: address.country, phone: address.phone
        },
        paymentMethod,
        items: validated.items.map(item => ({
          product: item.productId,
          // Variable products: the backend re-prices from THIS variant (client price ignored).
          ...(item.variantId && { variantId: item.variantId }),
          quantity: item.quantity,
          price: item.unitPrice,
        })),
        subtotal: validated.subtotal,
        tax: validated.tax,
        // Delivery fees are computed by the server from the rate card; only the
        // offer the customer SAW applied is sent. If it ended since, the server
        // answers 409 and nothing is charged.
        applyDeliveryFeeOffer: pricing.quote?.deliveryFees?.offer.applied === true,
        // Coupon + karma intent. The backend recomputes the authoritative discount
        // and totalAmount server-side (client values below are ignored for pricing).
        couponCode: pricing.couponCode,
        redeemKarmaPoints: pricing.redeemKarmaPoints || 0,
        discount: pricing.quote?.discount ?? 0,
        totalAmount: pricing.quote?.totalAmount ?? validated.total,
        // The account type the total on screen was priced for. If accounts switched
        // this customer meanwhile, the server answers 409 and nothing is charged.
        ...(!isGuest && pricing.quote?.accountType && { pricedAccountType: pricing.quote.accountType }),
        // "The customer saw ₹0." Without it the server refuses a ₹0 order (409).
        ...(freeWithCoupon && { confirmFreeOrder: true }),
      };

      const endpoint = isGuest ? '/orders/guest' : '/orders';
      orderAttemptRef.current = orderAttemptKeyFor(
        orderAttemptRef.current,
        orderAttemptFingerprint(
          validated.items.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })),
          {
            ...orderData.shippingAddress,
            paymentMethod,
            buyerType: orderData.buyer.type,
            gstin: isEnterprise ? normalizeGstin(business.gstin) : '',
          },
          { couponCode: pricing.couponCode, redeemKarmaPoints: pricing.redeemKarmaPoints },
        ),
      );
      const response = await apiClient.post(endpoint, orderData, {
        headers: { 'Idempotency-Key': orderAttemptRef.current.key },
      }) as any;
      const newOrderId = response.order._id;
      // Authoritative charged amount comes back on the created order (post-discount).
      const chargedTotal = response.order.totalAmount ?? pricing.quote?.totalAmount ?? validated.total;

      if (isGuest) {
        safeLocal.setJSON('pendingClaim', {
          orderId: newOrderId, email: guestEmail, phone: guestPhone,
          magicToken: response.magicLinkToken
        });
      }

      if (response.order.freeCheckout) {
        // ₹0 with a coupon: the server already confirmed the order. No payment window.
        purchasedRef.current = true;
        trackPurchase({
          orderId: newOrderId,
          value: 0,
          itemCount: lastItemCountRef.current,
          ...lastAttributionRef.current,
        });
        await clearCart();
        router.push(`/order/${newOrderId}/success`);
      } else if (paymentMethod === PAYMENT_METHODS.RAZORPAY) {
        // Pass the post-discount charged total as a hint for the Razorpay modal display.
        // The backend /razorpay/create-order ignores this and uses order.totalAmount
        // from the DB — the browser never controls the charged amount.
        const placed = {
          orderId: newOrderId,
          amount: chargedTotal,
          details: {
            name: user?.name || address.fullName,
            email: user?.email || guestEmail || '',
            phone: address.phone,
          },
          displayOptions: { startMethod: razorpayStartMethodForChoice(paymentChoice) },
        };
        placedPaymentRef.current = placed;
        setOrderId(newOrderId);
        await processPayment(placed.orderId, placed.amount, placed.details, placed.displayOptions);
      } else {
        // Mark the purchase BEFORE clearCart() so the empty-cart guard effect
        // doesn't redirect us to /cart instead of showing the confirmation step.
        purchasedRef.current = true;
        setOrderId(newOrderId);
        await clearCart();
        setCurrentStep('confirmation');
      }
    } catch (err: any) {
      if (err?.status === 409 && /now ₹0|already being placed/.test(err.message || '')) {
        // ₹0 order: the total changed to ₹0 since the page priced it, or the first
        // click is still placing it. Nothing was charged; say so and let them look.
        toast.error(err.message, { duration: 8000 });
      } else if (err?.status === 409) {
        // The Black Friday offer ended between the quote and Pay. Drop the intent so
        // the summary re-quotes with the fees, and let the customer review the new
        // total before paying — never charge more than they were shown.
        setOfferRequested(false);
        toast.error(err.message || 'The ₹0 delivery fees offer has ended. Please review your new total.', { duration: 8000 });
      } else {
        toast.error(err.message || 'Failed to place order');
        // Report only (the "Website errors" page): the HTTP status and message, no cart or address.
        reportClientError({ feature: 'checkout', step: 'place-order', error: err, message: err?.message || 'Failed to place order', context: { httpStatus: httpStatusOf(err), paymentMethod } });
      }
    } finally {
      setLoading(false);
    }
  };

  if (authLoading || cartLoading) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-gold mx-auto"></div>
          <p className="mt-4 text-ink/70 font-display">Loading checkout...</p>
        </div>
      </div>
    );
  }

  // Checkout requires an account. Guests keep their cart (it lives server-side by
  // session and merges into the account on login) but must sign in or register to
  // proceed. `redirect=/checkout` returns them here afterwards.
  if (isGuest) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-obsidian border border-hairline rounded-lg p-8 text-center">
          <div className="bg-gold/10 border border-gold/30 rounded-full w-16 h-16 flex items-center justify-center mx-auto mb-6">
            <LogIn className="h-8 w-8 text-gold" />
          </div>
          <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold mb-2 font-semibold">Almost there</p>
          <h1 className="text-2xl font-display font-bold text-ink tracking-[-0.01em] mb-3">Sign in to check out</h1>
          <p className="text-ink/70 font-display text-sm mb-8">
            Your cart is saved. Log in or create an account to complete your order — your items will be waiting.
          </p>
          <div className="space-y-3">
            <Link
              href="/login?redirect=/checkout"
              className="block w-full bg-gold hover:opacity-90 text-white font-display font-bold py-3 rounded-full transition-colors"
            >
              Log In
            </Link>
            <Link
              href="/register?redirect=/checkout"
              className="block w-full bg-obsidian-raised border border-hairline text-ink hover:border-gold/40 font-display font-bold py-3 rounded-full transition-colors"
            >
              Create Account
            </Link>
          </div>
          <button
            onClick={() => router.push('/cart')}
            className="mt-6 text-ink-muted hover:text-ink font-display text-[12px] uppercase tracking-[0.12em] transition-colors font-semibold"
          >
            Back to cart
          </button>
        </div>
      </div>
    );
  }

  if (currentStep === 'confirmation' && orderId) {
    const isGuestOrder = safeLocal.get('pendingClaim');
    return (
      <div className="min-h-screen bg-obsidian-deep py-16">
        <div className="max-w-2xl mx-auto px-4 text-center">
          <div className="bg-green-500/10 border border-green-500/30 rounded-full w-24 h-24 flex items-center justify-center mx-auto mb-6">
            <Check className="h-12 w-12 text-green-700" />
          </div>
          <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold mb-2 font-semibold">Success</p>
          <h1 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-4">Order Placed!</h1>
          <p className="text-ink/70 font-display mb-2">Thank you for your order</p>
          <p className="text-lg font-display font-bold text-gold mb-8">Order ID: #{orderId}</p>

          {isGuestOrder && (
            <div className="bg-obsidian border border-gold/30 rounded-lg p-6 mb-8 text-left">
              <h3 className="font-display font-bold text-ink tracking-[-0.01em] text-xl mb-3">
                Claim Your Account
              </h3>
              <p className="text-ink/70 font-display mb-4">
                We&apos;ve sent a magic link to your email. Click the link to:
              </p>
              <ul className="text-ink/70 font-display mb-6 space-y-2 text-sm">
                <li className="flex items-center gap-2"><span className="text-green-700">✓</span> Track your order in real-time</li>
                <li className="flex items-center gap-2"><span className="text-green-700">✓</span> Get shipping updates</li>
                <li className="flex items-center gap-2"><span className="text-green-700">✓</span> View order history</li>
                <li className="flex items-center gap-2"><span className="text-green-700">✓</span> Easy returns &amp; support</li>
              </ul>
              <a href={`/claim-order?orderId=${orderId}`} className="inline-block bg-gold hover:opacity-90 text-white font-display font-bold px-8 py-3 rounded-full transition-colors">
                Claim My Account
              </a>
              <p className="text-xs text-ink-muted font-display mt-3">Or check your email for the magic link</p>
            </div>
          )}

          <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-8 max-w-md mx-auto text-left">
            <h3 className="font-display font-bold text-ink uppercase tracking-[0.12em] text-sm mb-4">Payment Details</h3>
            <div className="flex justify-between mb-3 text-sm">
              <span className="text-ink-muted font-display">Method</span>
              <span className="text-ink/70 font-display font-bold">{PAYMENT_CHOICE_LABELS[paymentChoice]}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-ink-muted font-display">Status</span>
              {/* Payment is captured but the order is confirmed asynchronously by the
                  webhook/reconciliation — don't claim a hard "Success" here. */}
              <span className="font-display font-bold text-gold">
                Received — confirming
              </span>
            </div>
          </div>

          <div className="flex gap-4 justify-center">
            <button onClick={() => router.push(`/orders/${orderId}`)} className="bg-gold hover:opacity-90 text-white font-display font-bold px-6 py-3 rounded-full transition-colors">
              View Order Details
            </button>
            <button onClick={() => { safeLocal.remove('pendingClaim'); router.push('/products'); }} className="bg-obsidian-raised border border-hairline text-ink/70 hover:text-ink font-display font-bold px-6 py-3 rounded-full transition-colors">
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  const steps: { id: CheckoutStep; label: string; icon: any }[] = [
    { id: 'cart', label: 'Cart', icon: Package },
    { id: 'address', label: 'Shipping', icon: MapPin },
    { id: 'payment', label: 'Payment', icon: CreditCard },
    { id: 'review', label: 'Review', icon: Check },
  ];

  /*
    Going back (owner, pilot order 2026-12-17): from Payment or Review the customer can
    return to an earlier step — e.g. to change the payment method — and everything
    typed is kept, because every field lives in this component's state. Never once an
    order has been created (its payment is all that is left) or while one is being placed.
  */
  const currentIndex = steps.findIndex((s) => s.id === currentStep);
  const canGoBack = !loading && !isRazorpayProcessing && !placedPaymentRef.current;
  const goBackTo = (target: CheckoutStep) => {
    if (!canGoBack) return;
    if (steps.findIndex((s) => s.id === target) >= currentIndex) return;
    setPriceConfirmationPending(false);
    setCurrentStep(target);
  };
  const backButtonClass = 'mb-4 inline-flex items-center gap-1 text-sm text-gold hover:text-ink font-display font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

  const inputClass = 'w-full bg-obsidian-raised border border-hairline text-ink placeholder:text-ink-muted rounded-lg px-4 py-2.5 focus:outline-none focus:border-gold font-display text-sm transition-colors';

  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      <div className="max-w-4xl mx-auto px-4">
        <ChristmasPageBand />
        <div className="mb-10">
          <p className="font-display text-[12px] uppercase tracking-[0.12em] text-gold font-semibold">Secure</p>
          <h1 className="mt-4 text-[clamp(24px,3vw,36px)] font-bold leading-[0.95] tracking-[-0.01em] text-ink">Checkout</h1>
        </div>

        {/* Progress Steps */}
        {/* Fits a 320px phone: circles shrink and connectors flex, so all four steps stay on screen. */}
        <div ref={stepTopRef} className="mx-auto mb-12 flex w-full max-w-xl scroll-mt-24 items-start">
          {steps.map((step, index) => {
            const Icon = step.icon;
            const isActive = step.id === currentStep;
            const isCompleted = currentIndex > index;
            // A finished step is a button back to it (goBackTo keeps everything typed).
            const clickable = isCompleted && canGoBack;
            const circle = (
              <>
                <div className={`w-10 h-10 sm:w-12 sm:h-12 rounded-full flex items-center justify-center transition-colors ${isActive ? 'bg-gold text-white' : isCompleted ? 'bg-green-500/20 border border-green-500/50 text-green-700' : 'bg-obsidian-raised border border-hairline text-ink-muted'}${clickable ? ' group-hover:border-gold group-hover:text-gold' : ''}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <span className={`text-[10px] sm:text-xs mt-2 font-display font-bold uppercase tracking-wider sm:tracking-widest ${isActive ? 'text-gold' : isCompleted ? 'text-green-700' : 'text-ink-muted'}${clickable ? ' underline-offset-2 group-hover:underline' : ''}`}>{step.label}</span>
              </>
            );
            return (
              <div key={step.id} className={`flex min-w-0 items-center ${index < steps.length - 1 ? 'flex-1' : ''}`}>
                {clickable ? (
                  <button
                    type="button"
                    onClick={() => goBackTo(step.id)}
                    aria-label={`Back to ${step.label}`}
                    className="group flex shrink-0 flex-col items-center"
                  >
                    {circle}
                  </button>
                ) : (
                  <div className="flex shrink-0 flex-col items-center" aria-current={isActive ? 'step' : undefined}>{circle}</div>
                )}
                {index < steps.length - 1 && (
                  <div className={`mb-6 h-px min-w-3 flex-1 mx-1.5 sm:mx-4 ${isCompleted ? 'bg-green-500/50' : 'bg-obsidian-raised'}`} />
                )}
              </div>
            );
          })}
        </div>

        {/* Cart Review */}
        {currentStep === 'cart' && (
          <div>
            <h2 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-display font-bold text-ink tracking-[-0.01em] mb-4 focus:outline-none">Review Your Cart</h2>

            {stockValidationErrors.length > 0 && (
              <div className="mb-6 bg-red-500/10 border border-red-500/30 rounded-lg p-4">
                <h3 className="font-display font-bold text-red-600 uppercase tracking-wide mb-2 flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5" />
                  Stock Availability Issues
                </h3>
                <ul className="space-y-2">
                  {stockValidationErrors.map((error, idx) => (
                    <li key={idx} className="text-red-600 text-sm font-display flex items-start gap-2">
                      <span className="text-red-600 mt-1">·</span>
                      <span>
                        {error.name ? <strong>{error.name}:</strong> : null}{' '}
                        {error.message}
                        {error.availableStock !== undefined && (
                          <span className="block text-xs mt-1 text-red-600">Available: {error.availableStock} | In cart: {error.requestedQuantity}</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-ink-muted font-display mt-3">Please update your cart before proceeding to checkout.</p>
              </div>
            )}

            <div className="space-y-3 mb-8">
              {cart?.items.map((item: any) => (
                <div key={`${item.product._id}-${item.variantId ?? ''}`} className="flex items-center gap-4 bg-obsidian border border-hairline rounded-lg p-4">
                  <div className="w-16 h-16 bg-obsidian-raised border border-hairline rounded-lg shrink-0 overflow-hidden">
                    <EnhancedImage
                      src={firstImageUrl(item.product.images)}
                      alt={item.product.name}
                      width={64}
                      height={64}
                      context="product"
                      className="object-cover w-full h-full"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display text-ink tracking-[-0.01em] text-sm">{item.product.name}</h3>
                    {item.variantLabel && (
                      <p className="text-[12px] uppercase tracking-[0.12em] text-gold mt-0.5 font-semibold">{item.variantLabel}</p>
                    )}
                    <p className="text-ink-muted font-display text-xs mt-0.5">Qty: {item.quantity}</p>
                    {/* Server-decided: the catalogue price moved since this was added. */}
                    <PriceChangeNotice
                      change={item.priceChange}
                      formatMoney={(n) => formatRupees(n, { exact: true })}
                      className="mt-1"
                    />
                    {/* Server-priced Diwali offer for this line (never computed here). */}
                    <FestivalOfferTag
                      offer={findFestivalOfferLine(reviewQuote, item.product._id, item.variantId)}
                      formatMoney={(n) => formatRupees(n, { exact: true })}
                      mrp={findFestivalOfferLine(reviewQuote, item.product._id, item.variantId)?.mrp}
                      className="mt-1"
                    />
                  </div>
                  {(() => {
                    const offerLine = findFestivalOfferLine(reviewQuote, item.product._id, item.variantId);
                    // The server's line total (quote.lines) — what the total below is the sum of.
                    const { lineTotal } = resolveLinePrice(reviewQuote, item);
                    return (
                      <div className="text-right">
                        <p className="font-display font-bold text-gold">{formatRupees(lineTotal, { exact: true })}</p>
                        {offerLine && (
                          <p className="text-xs text-ink-muted line-through">{formatRupees(offerLine.basePrice * item.quantity, { exact: true })}</p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>

            <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6">
              <div className="space-y-3 mb-4 border-b border-hairline pb-4">
                <div className="flex justify-between text-sm">
                  {/* Before GST, so the rows add up to the Total (see cart/page.tsx). */}
                  <span className="text-ink-muted font-display">Subtotal (before GST)</span>
                  <span className="text-ink/70 font-display">
                    {reviewQuote?.subtotalBeforeTax != null ? formatRupees(reviewQuote.subtotalBeforeTax, { exact: true }) : '—'}
                  </span>
                </div>
                {reviewQuote && (reviewQuote.savings?.festival ?? 0) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-[#b4231a] dark:text-[#ff8a7a] font-display">{offerLabel.icon} {offerLabel.name} saving (already in prices)</span>
                    <span className="text-[#b4231a] dark:text-[#ff8a7a] font-display">{formatRupees(reviewQuote.savings.festival!, { exact: true })}</span>
                  </div>
                )}
                {reviewQuote && reviewQuote.couponDiscount > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gold font-display">Discount ({reviewQuote.appliedCoupon?.code})</span>
                    <span className="text-gold font-display">−{formatRupees(reviewQuote.couponDiscount, { exact: true })}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span className="text-ink-muted font-display">Tax (18% GST)</span>
                  <span className="text-ink/70 font-display">
                    {reviewQuote ? formatRupees(reviewQuote.tax, { exact: true }) : '—'}
                  </span>
                </div>
                {/* Itemised delivery fees (or "₹0 (no delivery fee)" while fees are off),
                    priced for the PIN typed here; the order uses the address's PIN. */}
                <DeliveryFeeBreakdown
                  fees={reviewQuote ? (reviewQuote.deliveryFees ?? null) : undefined}
                  loading={reviewQuoteLoading}
                  requested={offerRequested}
                  onRequestChange={setOfferRequested}
                  savings={reviewQuote?.savings ?? null}
                  shipsFrom={reviewQuote?.shipsFrom}
                  pinInput={{ value: deliveryPin, onChange: setDeliveryPin }}
                />
                {/* "Expected delivery: …" once the PIN is known; nothing before. */}
                <CheckoutDeliveryEstimate
                  productIds={(cart?.items || []).map((it: any) => it.product?._id)}
                  pin={deliveryPin}
                />
              </div>
              <div className="flex justify-between">
                <span className="font-display text-ink tracking-[-0.01em]">Total</span>
                <span className="text-xl font-display font-bold text-gold">
                  {/* Never a confident figure before the server has given one. Printing the
                      undiscounted total while the quote is in flight is what made checkout
                      contradict the cart the shopper had just left. */}
                  {reviewQuote
                    ? formatRupees(reviewQuote.totalAmount, { exact: true })
                    : reviewQuoteLoading ? 'Working it out…' : '—'}
                </span>
              </div>
              {/* Business (B2B) accounts get no offers (owner 2026-11-30): no code box. */}
              {isBusinessAccount ? (
                <p className="mt-4 text-xs text-ink-muted font-display">
                  Business account: you pay the regular website price and get a GST invoice. Offers and coupons
                  are for personal customers.
                </p>
              ) : (
                <PromoCodeBox refusal={couponRefusal(reviewQuote, reviewCouponCode, cart?.couponCode)} />
              )}
            </div>

            <button
              onClick={() => {
                // The PIN typed on the cart carries into a blank address form, so the
                // customer is not asked for it twice. A saved address keeps its own.
                if (deliveryPin) setAddress((prev) => (prev.postalCode.trim() ? prev : { ...prev, postalCode: deliveryPin }));
                setCurrentStep('address');
              }}
              disabled={stockValidationErrors.length > 0}
              className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-3 rounded-full disabled:bg-obsidian-deep disabled:text-ink-muted disabled:cursor-not-allowed transition-colors"
            >
              Continue to Shipping
            </button>
          </div>
        )}

        {/* Shipping Address */}
        {currentStep === 'address' && (
          <div>
            <h2 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-display font-bold text-ink tracking-[-0.01em] mb-6 focus:outline-none">Shipping Address</h2>

            {isAuthenticated && (
              <div className="mb-6 bg-obsidian border border-hairline rounded-lg p-5">
                <label htmlFor="checkout-updatesEmail" className="mb-1 block text-xs font-display font-semibold text-ink/70">
                  Email for order updates
                </label>
                <input
                  id="checkout-updatesEmail"
                  type="email"
                  autoComplete="email"
                  value={updatesEmail}
                  onChange={(e) => { updatesEmailTouched.current = true; setUpdatesEmail(e.target.value); }}
                  aria-invalid={emailOptIn && updatesEmail.trim() !== '' && !updatesEmailValid ? true : undefined}
                  aria-describedby="checkout-updatesEmail-hint"
                  className={inputClass}
                />
                <p id="checkout-updatesEmail-hint" className="mt-1 text-xs font-display text-ink-muted">
                  {emailOptIn && updatesEmail.trim() !== '' && !updatesEmailValid
                    ? <span className="text-red-600">{BAD_UPDATES_EMAIL}</span>
                    : 'Your login email is filled in — change it if you want updates somewhere else. You choose WhatsApp and/or email before you pay.'}
                </p>
              </div>
            )}

            {!isAuthenticated && (
              <div className="mb-6 bg-obsidian border border-hairline rounded-lg p-6">
                <h3 className="font-display text-ink tracking-[-0.01em] mb-4 flex items-center gap-2">
                  <span className="text-xl">📧</span>
                  Contact Information
                </h3>
                <div className="space-y-4">
                  <div>
                    <label className="block text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-1">Email Address</label>
                    <input type="email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} placeholder="your@email.com" className={inputClass} required={!guestPhone} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-1">Phone Number</label>
                    <input type="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="10-digit mobile number" className={inputClass} required={!guestEmail} />
                  </div>
                  <div className="bg-gold/10 border border-gold/30 rounded-lg p-4">
                    <p className="text-sm text-ink/70 font-display">
                      <span className="text-gold font-display font-bold">Quick Checkout:</span> No account needed! We&apos;ll send you a magic link to track your order.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ── Buyer category ──────────────────────────────────────────────
                Deliberately OUTSIDE the saved-address / new-address branches
                below: it applies to the order, not to an address, and putting it
                inside the new-address form would hide it from every returning
                customer who picks a saved address — i.e. from most repeat B2B
                buyers, the exact people this exists for.

                Which option is selected decides which half of /terms §17 governs
                the sale, so the copy names the consequence rather than just
                labelling the choice. Enterprise is gated on a valid GSTIN
                (enforced server-side in services/buyerService.js) so nobody
                lands in the arbitration track just to get a GST number onto a
                receipt. */}
            <div className="bg-obsidian border border-hairline rounded-lg p-5 mb-6">
              <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-3">
                Who is this purchase for?
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  { value: BUYER_TYPES.INDIVIDUAL, label: 'Individual', hint: 'A personal purchase.' },
                  { value: BUYER_TYPES.ENTERPRISE, label: 'Business / Enterprise', hint: 'Buying for a GST-registered business.' },
                ].map((option) => (
                  <label
                    key={option.value}
                    className={`border rounded-sm p-3 cursor-pointer transition-colors ${
                      buyerType === option.value ? 'border-gold bg-gold/5' : 'border-hairline bg-obsidian-raised hover:border-gold/40'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="buyerType"
                        value={option.value}
                        checked={isEnterprise ? option.value === BUYER_TYPES.ENTERPRISE : buyerType === option.value}
                        disabled={isBusinessAccount && option.value !== BUYER_TYPES.ENTERPRISE}
                        onChange={() => setBuyerType(option.value)}
                        className="h-4 w-4 accent-gold"
                      />
                      <span className="font-display text-sm text-ink">{option.label}</span>
                    </span>
                    <span className="block text-xs text-ink-muted font-display mt-1 pl-6">{option.hint}</span>
                  </label>
                ))}
              </div>

              {isBusinessAccount && (
                <p className="text-xs text-ink-muted font-display mt-3">
                  Your account is a business account, so this order is a business purchase at the regular
                  website price. To change your account type, please contact us.
                </p>
              )}
              {/* Offered, not assumed — see the prefill note above. */}
              {hasSavedBusiness && !isEnterprise && (
                <p className="text-xs text-ink-muted font-display mt-3">
                  Your saved business details are ready if you pick Business / Enterprise.
                </p>
              )}

              {isEnterprise && (
                <div className="mt-4 space-y-3">
                  <input
                    type="text"
                    placeholder="Registered legal name"
                    value={business.legalName}
                    onChange={(e) => setBusiness({ ...business, legalName: e.target.value })}
                    className={inputClass}
                    aria-label="Registered legal name"
                  />
                  <div>
                    <input
                      type="text"
                      placeholder="GSTIN (e.g. 27AAPFU0939F1ZV)"
                      value={business.gstin}
                      onChange={(e) => setBusiness({ ...business, gstin: e.target.value.toUpperCase() })}
                      className={inputClass}
                      maxLength={20}
                      aria-label="GSTIN"
                      aria-invalid={Boolean(business.gstin) && !gstinCheck.valid}
                      aria-describedby="gstin-feedback"
                    />
                    {/* Immediate feedback. A check-digit failure is a typo, and
                        catching it while the buyer is looking at the field is the
                        difference between a correction and a wrong tax number
                        printed on the receipt we email them. */}
                    <p id="gstin-feedback" className="text-xs font-display mt-1.5" aria-live="polite">
                      {!business.gstin ? (
                        <span className="text-ink-muted">Your 15-character GST identification number.</span>
                      ) : gstinCheck.valid ? (
                        <span className="text-green-700">Valid · registered in {gstinCheck.state}</span>
                      ) : (
                        <span className="text-yellow-700">{gstinCheck.message}</span>
                      )}
                    </p>
                  </div>

                  <label className="flex items-center gap-2 text-sm text-ink/70 font-display">
                    <input
                      type="checkbox"
                      checked={billingSameAsShipping}
                      onChange={(e) => setBillingSameAsShipping(e.target.checked)}
                      className="h-4 w-4 accent-gold rounded border-hairline bg-obsidian-raised"
                    />
                    Billing address is the same as the delivery address
                  </label>

                  {!billingSameAsShipping && (
                    <div className="space-y-3">
                      <input type="text" aria-label="Billing address" placeholder="Billing address" value={business.billingLine1} onChange={(e) => setBusiness({ ...business, billingLine1: e.target.value })} className={inputClass} />
                      <input type="text" aria-label="Billing address line 2" placeholder="Billing address line 2 (optional)" value={business.billingLine2} onChange={(e) => setBusiness({ ...business, billingLine2: e.target.value })} className={inputClass} />
                      <div className="grid grid-cols-2 gap-3">
                        <input type="text" aria-label="Billing city" placeholder="Billing city" value={business.billingCity} onChange={(e) => setBusiness({ ...business, billingCity: e.target.value })} className={inputClass} />
                        <input type="text" aria-label="Billing postal code" placeholder="Billing postal code" value={business.billingPostalCode} onChange={(e) => setBusiness({ ...business, billingPostalCode: e.target.value })} className={inputClass} />
                      </div>
                    </div>
                  )}

                  {/* There is deliberately NO billing-state field. GST
                      registration is per state, so the GSTIN already fixes it;
                      the server derives and stores it from there. A typed state
                      could only ever disagree with the number beside it. */}
                  {gstinCheck.valid && (
                    <p className="text-xs text-ink-muted font-display">
                      Billing state is taken from your GSTIN: <span className="text-ink/70">{gstinCheck.state}</span>.
                    </p>
                  )}
                </div>
              )}
            </div>

            {!showAddressForm && savedAddresses.length > 0 && (
              <div className="space-y-4 mb-6">
                {savedAddresses.map((addr, index) => (
                  <div
                    key={index}
                    className={`border rounded-sm p-4 cursor-pointer transition-colors ${selectedAddressIndex === index ? 'border-gold bg-gold/5' : 'border-hairline bg-obsidian hover:border-gold/40'}`}
                    onClick={() => {
                      setSelectedAddressIndex(index);
                      setAddress(fromSaved(addr));
                    }}
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex-1">
                        <p className="font-display text-ink tracking-[-0.01em] text-sm">{addr.fullName}</p>
                        {streetLines(addr).map((line, i) => (
                          <p key={i} className={`text-ink/70 font-display text-sm ${i === 0 ? 'mt-1' : ''}`}>{line}</p>
                        ))}
                        {!isAddressComplete(savedAddressStreet(addr)) && (
                          <p className="mt-1 inline-block rounded-sm bg-amber-50 px-2 py-0.5 text-xs font-display text-amber-800">
                            Needs a few more details — you&apos;ll be asked to add them
                          </p>
                        )}
                        <p className="text-ink/70 font-display text-sm">{addr.city}, {addr.state} {addr.postalCode}</p>
                        <p className="text-ink-muted font-display text-sm">{addr.phone}</p>
                      </div>
                      <div className="flex items-start gap-2 ml-4">
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (!confirm('Delete this address?')) return;
                            const newAddresses = savedAddresses.filter((_, i) => i !== index);
                            try {
                              await apiClient.put('/profile', { name: user?.name, email: user?.email, addresses: newAddresses });
                              setSavedAddresses(newAddresses);
                              if (selectedAddressIndex === index) setSelectedAddressIndex(null);
                              else if (selectedAddressIndex !== null && selectedAddressIndex > index) setSelectedAddressIndex(selectedAddressIndex - 1);
                              toast.success('Address deleted');
                            } catch { toast.error('Failed to delete address'); }
                          }}
                          className="text-ink-muted hover:text-red-600 p-1 transition-colors"
                          title="Delete address"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                        {selectedAddressIndex === index && (
                          <div className="bg-gold text-white p-1 rounded-full">
                            <Check className="h-4 w-4" />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}

                <button
                  onClick={() => { setShowAddressForm(true); setSelectedAddressIndex(null); setAddressErrors({}); setCompletingIndex(null); setAddress({ fullName: user?.name || '', ...EMPTY_ADDRESS }); }}
                  className="w-full py-3 border-2 border-dashed border-hairline rounded-full text-ink-muted hover:border-gold hover:text-gold flex items-center justify-center gap-2 transition-colors font-display font-bold text-[15px]"
                >
                  <Plus className="h-4 w-4" />
                  Add New Address
                </button>

                <button
                  onClick={handleAddressSubmit}
                  disabled={selectedAddressIndex === null}
                  className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-3 rounded-full disabled:bg-obsidian-deep disabled:text-ink-muted disabled:cursor-not-allowed transition-colors"
                >
                  Deliver to This Address
                </button>
              </div>
            )}

            {showAddressForm && (
              <form onSubmit={handleAddressSubmit} noValidate className="space-y-4">
                {savedAddresses.length > 0 && (
                  <button type="button" onClick={() => { setShowAddressForm(false); setCompletingIndex(null); }} className="text-sm text-gold hover:text-ink font-display font-bold uppercase tracking-[0.12em] transition-colors mb-2">
                    ← Back to Saved Addresses
                  </button>
                )}
                {/* noValidate: our own per-box messages replace the browser's
                    bubble, which named no field once the placeholders were gone. */}
                <AddressInput required field="fullName" label="Full name" autoComplete="name" value={address.fullName} error={addressErrors.fullName} className={inputClass} onChange={onAddressChange} />
                {completingIndex !== null && (
                  <p role="status" className="rounded-sm border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-display text-amber-900">
                    This saved address is missing some details. Please add your house name or flat number, street & area, and a nearby landmark so the courier doesn&apos;t have to call you.
                  </p>
                )}
                <AddressInput required field="houseNumber" label={ADDRESS_FIELD_TEXT.houseNumber.label} placeholder={ADDRESS_FIELD_TEXT.houseNumber.placeholder} autoComplete="address-line1" maxLength={ADDRESS_LIMITS.houseNumber} value={address.houseNumber} error={addressErrors.houseNumber} className={inputClass} onChange={onAddressChange} />
                <AddressInput required field="street" label={ADDRESS_FIELD_TEXT.addressLine1.label} placeholder={ADDRESS_FIELD_TEXT.addressLine1.placeholder} autoComplete="address-line2" maxLength={ADDRESS_LIMITS.street} value={address.street} error={addressErrors.street} className={inputClass} onChange={onAddressChange} />
                <AddressInput required field="landmark" label={ADDRESS_FIELD_TEXT.landmark.label} placeholder={ADDRESS_FIELD_TEXT.landmark.placeholder} autoComplete="off" maxLength={ADDRESS_LIMITS.landmark} value={address.landmark} error={addressErrors.landmark} className={inputClass} onChange={onAddressChange} />
                <div className="grid grid-cols-2 gap-4">
                  <AddressInput required field="city" label="City" autoComplete="address-level2" value={address.city} error={addressErrors.city} className={inputClass} onChange={onAddressChange} />
                  <AddressInput required field="state" label="State" autoComplete="address-level1" value={address.state} error={addressErrors.state} className={inputClass} onChange={onAddressChange} />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  {lockedPin ? (
                    <div>
                      <label htmlFor="checkout-postalCode" className={`mb-1 block text-xs font-display font-semibold text-ink/70${REQUIRED_STAR}`}>PIN code</label>
                      <input
                        id="checkout-postalCode"
                        name="postalCode"
                        value={lockedPin}
                        readOnly
                        aria-required
                        aria-describedby="checkout-postalCode-locked"
                        className={`${inputClass} cursor-not-allowed opacity-80`}
                      />
                      <p id="checkout-postalCode-locked" className="mt-1 text-xs font-display text-ink-muted">
                        Your delivery fee is for this PIN.{' '}
                        <button type="button" onClick={() => setCurrentStep('cart')} className="font-semibold text-gold underline hover:text-ink">
                          Change
                        </button>
                      </p>
                    </div>
                  ) : (
                    <AddressInput required field="postalCode" label="PIN code" placeholder="6 digits" inputMode="numeric" maxLength={6} autoComplete="postal-code" value={address.postalCode} error={addressErrors.postalCode} className={inputClass} onChange={onAddressChange} />
                  )}
                  <AddressInput required field="phone" label="Mobile number" placeholder="10 digits" type="tel" inputMode="tel" autoComplete="tel" value={address.phone} error={addressErrors.phone} className={inputClass} onChange={onAddressChange} />
                </div>
                {isAuthenticated && (
                  <div className="flex items-center gap-3 mt-2">
                    <input type="checkbox" id="saveAddress" checked={shouldSaveAddress} onChange={(e) => setShouldSaveAddress(e.target.checked)} className="h-4 w-4 accent-gold rounded border-hairline bg-obsidian-raised" />
                    <label htmlFor="saveAddress" className="text-sm text-ink/70 font-display">Save this address for future orders</label>
                  </div>
                )}
                {/* Partner invite (owner, 2026-12-17). New tab, so the checkout keeps what's typed. */}
                <p className="text-sm font-display text-ink/70" data-testid="partner-invite">
                  Do you want to become our partner?{' '}
                  <Link href="/partnership" target="_blank" rel="noopener" className="font-semibold text-gold underline hover:text-ink">
                    See how it works
                  </Link>
                </p>
                <button type="submit" className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-3 rounded-full transition-colors mt-4">
                  Continue to Payment
                </button>
              </form>
            )}
          </div>
        )}

        {/* Payment Method */}
        {currentStep === 'payment' && (
          <div>
            <button type="button" onClick={() => goBackTo('address')} disabled={!canGoBack} className={backButtonClass}>
              ← Back to Shipping
            </button>
            <h2 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-display font-bold text-ink tracking-[-0.01em] mb-6 focus:outline-none">Payment Method</h2>
            <div className="mb-8">
              <PaymentMethodSelector
                selectedMethod={paymentChoice}
                onSelect={(choice) => { if (isPaymentChoice(choice)) setPaymentChoice(choice); }}
              />
            </div>
            <button onClick={() => { trackAddPaymentInfo({ method: paymentChoice, value: lastCartTotalRef.current }); setCurrentStep('review'); }} className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-3 rounded-full transition-colors">
              Continue to Review
            </button>
          </div>
        )}

        {/* Review Order */}
        {currentStep === 'review' && (
          <div>
            {canGoBack && (
              <button type="button" onClick={() => goBackTo('payment')} className={backButtonClass}>
                ← Back to Payment
              </button>
            )}
            <h2 ref={stepHeadingRef} tabIndex={-1} className="text-xl font-display font-bold text-ink tracking-[-0.01em] mb-6 focus:outline-none">Review Your Order</h2>

            {/* Price-change confirmation banner — shown when server prices differ from CartContext */}
            {!paymentNotOpened && priceConfirmationPending && serverValidation && (
              <div className="mb-6 bg-yellow-500/10 border border-yellow-500/40 rounded-lg p-5">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-yellow-700 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <h3 className="font-display font-bold text-yellow-700 uppercase tracking-wide mb-1">Prices Updated</h3>
                    <p className="text-ink/70 font-display text-sm mb-4">
                      One or more item prices changed since you loaded this page. Please confirm the updated total before paying.
                    </p>
                    <div className="bg-obsidian border border-hairline rounded-lg p-4 mb-4 space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-ink-muted font-display">Previous total</span>
                        <span className="text-ink-muted font-display line-through">
                          {formatRupees((cart?.total || 0), { exact: true })}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-ink-muted font-display">Subtotal before GST (updated)</span>
                        <span className="text-ink/70 font-display">
                          {serverValidation.subtotalBeforeTax != null ? formatRupees(serverValidation.subtotalBeforeTax, { exact: true }) : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-ink-muted font-display">Tax (18% GST)</span>
                        <span className="text-ink/70 font-display">{formatRupees(serverValidation.tax, { exact: true })}</span>
                      </div>
                      <div className="flex justify-between border-t border-hairline pt-2">
                        <span className="font-display text-ink tracking-[-0.01em] text-sm">New Total</span>
                        <span className="text-lg font-display font-bold text-gold">{formatRupees(serverValidation.total, { exact: true })}</span>
                      </div>
                    </div>
                    <div className="flex gap-3">
                      <button
                        onClick={() => placeOrderWithValidation(serverValidation)}
                        disabled={loading || isRazorpayProcessing || !acceptedTerms || !hasValidPin || Boolean(updatesChannelError)}
                        className="flex-1 bg-green-600 hover:bg-green-700 text-white font-display font-bold uppercase tracking-[0.12em] py-2.5 rounded-lg disabled:bg-obsidian-deep disabled:text-ink-muted disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors text-sm"
                      >
                        {loading || isRazorpayProcessing ? (
                          <><Loader2 className="h-4 w-4 animate-spin" /><span>Processing...</span></>
                        ) : (
                          `Confirm & Pay ${formatRupees((pricing.quote?.totalAmount ?? serverValidation.total), { exact: true })}`
                        )}
                      </button>
                      <button
                        onClick={() => { setPriceConfirmationPending(false); router.push('/cart'); }}
                        className="px-4 bg-obsidian-raised border border-hairline text-ink/70 hover:text-ink font-display font-bold py-2.5 rounded-full transition-colors text-[15px]"
                      >
                        Back to Cart
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6 space-y-5">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Shipping Address</h3>
                  {canGoBack && (
                    <button type="button" onClick={() => goBackTo('address')} className="text-xs font-display font-semibold text-gold underline hover:text-ink">Change</button>
                  )}
                </div>
                <p className="text-ink font-display text-sm font-semibold">{address.fullName}</p>
                {streetLines({ houseNumber: address.houseNumber, addressLine1: address.street, landmark: address.landmark }).map((line, i) => (
                  <p key={i} className="text-ink/70 font-display text-sm">{line}</p>
                ))}
                <p className="text-ink/70 font-display text-sm">{address.city}, {address.state} {address.postalCode}</p>
                <p className="text-ink-muted font-display text-sm">{address.phone}</p>
                {!hasValidPin && (
                  <p role="alert" data-testid="review-pin-required" className="mt-2 text-sm font-display text-red-600">
                    {PIN_MISSING_AT_PAY}{' '}
                    <button type="button" onClick={() => { setShowAddressForm(true); setCompletingIndex(selectedAddressIndex); setCurrentStep('address'); }} className="underline font-semibold">
                      Edit address
                    </button>
                  </p>
                )}
              </div>
              <div className="border-t border-hairline pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em]">Payment Method</h3>
                  {canGoBack && (
                    <button type="button" onClick={() => goBackTo('payment')} className="text-xs font-display font-semibold text-gold underline hover:text-ink">Change</button>
                  )}
                </div>
                <p className="text-ink/70 font-display text-sm">{PAYMENT_CHOICE_LABELS[paymentChoice]}</p>
              </div>
              <div className="border-t border-hairline pt-4">
                {/* Coupon + karma + server-computed breakdown (single source of truth). */}
                <CheckoutSummary
                  items={(cart?.items || []).map((it: any) => ({ product: it.product._id, quantity: it.quantity, variantId: it.variantId ?? null }))}
                  isAuthenticated={isAuthenticated}
                  deliveryPin={address.postalCode}
                  buyerType={isEnterprise ? BUYER_TYPES.ENTERPRISE : BUYER_TYPES.INDIVIDUAL}
                  onChange={setPricing}
                />
                <CheckoutDeliveryEstimate
                  className="mt-3"
                  productIds={(cart?.items || []).map((it: any) => it.product?._id)}
                  pin={address.postalCode}
                />
              </div>
            </div>

            {/* Honest delivery expectation, right where the order is committed ("Nothing Extra"). */}
            <CheckoutDeliveryNote className="mb-6" />

            {/* ── WhatsApp order updates (consent for THIS order) ────────── */}
            <div className="bg-obsidian border border-hairline rounded-lg p-5 mb-6">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappOptIn}
                  onChange={(e) => setWhatsappOptIn(e.target.checked)}
                  className="h-4 w-4 mt-0.5 accent-gold rounded border-hairline bg-obsidian-raised shrink-0"
                  aria-describedby="whatsapp-detail"
                />
                <span className="text-sm text-ink/70 font-display">
                  Send my order updates on WhatsApp{address.phone ? <> to <span className="text-ink">{address.phone}</span></> : null}
                </span>
              </label>
              <label className="mt-3 flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={emailOptIn}
                  onChange={(e) => setEmailOptIn(e.target.checked)}
                  className="h-4 w-4 mt-0.5 accent-gold rounded border-hairline bg-obsidian-raised shrink-0"
                  aria-describedby="whatsapp-detail"
                />
                <span className="text-sm text-ink/70 font-display">
                  Send my order updates on email{updatesEmail.trim() ? <> to <span className="text-ink break-all">{updatesEmail.trim()}</span></> : null}
                </span>
              </label>
              <p id="whatsapp-detail" className="text-xs text-ink-muted font-display mt-2 pl-7">
                Order confirmation, shipping, delivery and refund updates only — no offers. Keep at least one ticked.
              </p>
              {updatesChannelError && (
                <p role="alert" data-testid="updates-channel-error" className="mt-2 pl-7 text-sm font-display text-red-600">
                  {updatesChannelError}{' '}
                  {updatesChannelError === BAD_UPDATES_EMAIL && (
                    <button type="button" onClick={() => setCurrentStep('address')} className="underline font-semibold">Change email</button>
                  )}
                </p>
              )}
            </div>

            {/* ── Legal acceptance ─────────────────────────────────────────
                Unticked by default and not remembered between orders: consent
                has to be given for THIS purchase, and a pre-ticked or persisted
                box is exactly what makes a recorded acceptance worthless.

                The enterprise wording names the arbitration clause explicitly.
                §17B waives the consumer-forum route and seats disputes in
                Ernakulam — a buyer agreeing to that should not have to open the
                terms to discover it. The version shown is the one the server
                will record. */}
            <div className="bg-obsidian border border-hairline rounded-lg p-5 mb-6">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="h-4 w-4 mt-0.5 accent-gold rounded border-hairline bg-obsidian-raised shrink-0"
                  aria-describedby="terms-detail"
                />
                <span className="text-sm text-ink/70 font-display">
                  I have read and accept the{' '}
                  <Link href={LEGAL_LINKS.terms.href} target="_blank" className="text-gold hover:text-ink transition-colors underline">
                    {LEGAL_LINKS.terms.label}
                  </Link>{' '}
                  and the{' '}
                  <Link href={LEGAL_LINKS.privacy.href} target="_blank" className="text-gold hover:text-ink transition-colors underline">
                    {LEGAL_LINKS.privacy.label}
                  </Link>
                  .
                </span>
              </label>
              <p id="terms-detail" className="text-xs text-ink-muted font-display mt-2 pl-7">
                {isEnterprise ? (
                  <>
                    As a Business / Enterprise buyer, section 17B applies: disputes go to
                    arbitration under the Arbitration and Conciliation Act, 1996, seated in
                    Ernakulam, Kerala, and the courts there have exclusive jurisdiction.
                  </>
                ) : (
                  <>
                    As an individual buyer, section 17A applies: your right to approach the
                    Consumer Disputes Redressal Commission is unaffected, and you are not
                    required to arbitrate.
                  </>
                )}{' '}
                <span className="text-ink-muted/70">(terms version {CURRENT_TERMS_VERSION})</span>
              </p>
              {/* A return condition, shown before the buyer pays. */}
              <p className="text-xs text-ink-muted font-display mt-2 pl-7">
                {UNBOXING_VIDEO_NOTE} Please record one continuous video while opening your parcel. See our{' '}
                <Link href={LEGAL_LINKS.returns.href} target="_blank" className="text-gold hover:text-ink transition-colors underline">
                  {LEGAL_LINKS.returns.label}
                </Link>
                .
              </p>
            </div>

            {/* Reminder: the offer is live but not tapped. The customer still decides —
                not tapping means paying the fees (owner's decision) — but they are told
                plainly, once more, right before paying. */}
            {pricing.quote?.deliveryFees?.offer.available && !pricing.quote.deliveryFees.offer.applied && (
              <div className="mb-4 flex flex-col gap-2 rounded-lg border-2 border-[#E3132C] bg-[#E3132C]/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm font-display text-ink">
                  You haven&apos;t applied your <strong>{saleEventName(pricing.quote.deliveryFees.offer.code)} offer</strong> — save{' '}
                  <strong>{formatRupees(pricing.quote.deliveryFees.total, { exact: true })}</strong> on delivery fees.
                </p>
                <button
                  type="button"
                  onClick={() => setOfferRequested(true)}
                  disabled={offerRequested}
                  className="shrink-0 rounded-lg bg-[#E3132C] px-4 py-2 text-sm font-display font-bold uppercase tracking-wide text-[#fff] hover:bg-[#c40f25] disabled:opacity-70"
                >
                  {offerRequested ? 'Applying…' : 'Apply offer'}
                </button>
              </div>
            )}

            {/* In Place Order's own spot, under the customer's thumb on a phone. */}
            {paymentNotOpened && (
              <PaymentNotOpenedCard
                message={paymentNotOpened.message}
                retryable={paymentNotOpened.retryable}
                retrying={isRazorpayProcessing}
                onRetry={retryPlacedPayment}
                orderHref={!isGuest && orderId ? `/orders/${orderId}` : null}
              />
            )}

            {!priceConfirmationPending && !paymentNotOpened && (
              <button
                onClick={handlePlaceOrder}
                disabled={loading || isRazorpayProcessing || !acceptedTerms || !hasValidPin || Boolean(updatesChannelError)}
                className="w-full bg-green-600 hover:bg-green-700 text-white font-display font-bold uppercase tracking-[0.12em] py-3 rounded-lg disabled:bg-obsidian-deep disabled:text-ink-muted disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
              >
                {loading || isRazorpayProcessing ? (
                  <><Loader2 className="h-5 w-5 animate-spin" /><span>Processing...</span></>
                ) : freeWithCoupon ? (
                  'Place Order · ₹0 to pay'
                ) : (
                  'Place Order'
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
