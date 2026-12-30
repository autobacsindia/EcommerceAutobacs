'use client';

/**
 * Book a pre-order: vehicle, address, consent, then Razorpay for the 40% token.
 *
 * Every amount here comes from GET /pre-orders/quote. The price shown is sent back only
 * so the server can refuse (409) if it has changed; the server charges its own number.
 * Nothing on this page confirms a booking: the verified payment webhook does.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'react-hot-toast';
import { useAuth } from '@/context/AuthContext';
import { useRequireAuth } from '@/lib/hooks/useRequireAuth';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { formatCurrency } from '@/lib/utils';
import StreetFields from '@/components/address/StreetFields';
import BoldText from '@/components/preorder/BoldText';
import { firstAddressError, validateCheckoutAddress, type CheckoutAddressInput } from '@/lib/checkout/addressValidation';
import { randomKey } from '@/lib/checkout/orderAttemptKey';
import { enterpriseBlockError } from '@/lib/legal/checkoutBuyer';
import { BUYER_TYPES, checkGstin, normalizeGstin } from '@/lib/legal/buyerTypes';
import { CURRENT_PREORDER_TERMS_VERSION } from '@/lib/legal/legalVersions';
import { PREORDER_CHECKBOX_LABEL, PREORDER_CONSENT } from '@/lib/legal/preOrderTerms';
import { PREORDER_TERMS_PATH } from '@/lib/preorder/preOrderSwitch';

export interface PreOrderQuote {
  product: { id: string; name: string; image: string | null };
  variant: { id: string; label: string } | null;
  price: number;
  token: number;
  balance: number;
  tokenPercent: number;
  termsVersion: string;
}

const VEHICLE_FIELDS = [
  ['make', 'Make', 'Toyota'],
  ['model', 'Model', 'Hilux'],
  ['variant', 'Variant', 'High 4x4 AT'],
  ['year', 'Year', '2025'],
] as const;

const PLACE_FIELDS = [
  ['fullName', 'Full name', 'name'],
  ['phone', 'Mobile number', 'tel'],
  ['city', 'City', 'address-level2'],
  ['state', 'State', 'address-level1'],
  ['postalCode', 'PIN code', 'postal-code'],
] as const;

const input = 'w-full bg-obsidian-raised border border-hairline text-ink placeholder:text-ink-muted rounded-lg px-4 py-2.5 focus:outline-none focus:border-gold font-display text-sm';
const label = 'mb-1 block text-sm text-ink/70 font-display';
const card = 'bg-obsidian border border-hairline rounded-lg p-6';
const title = 'font-display text-ink text-lg mb-4';

export default function BookingForm({ productId, variantId, slug }: { productId: string; variantId: string | null; slug: string }) {
  useRequireAuth();
  const { user, isAuthenticated } = useAuth();

  const [quote, setQuote] = useState<PreOrderQuote | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [vehicle, setVehicle] = useState({ make: '', model: '', variant: '', year: '', modifications: '' });
  const [address, setAddress] = useState<CheckoutAddressInput>({
    fullName: '', houseNumber: '', street: '', landmark: '', city: '', state: '', postalCode: '', phone: '',
  });
  const [forBusiness, setForBusiness] = useState(false);
  const [business, setBusiness] = useState({ legalName: '', gstin: '', line1: '', city: '', postalCode: '' });
  const [sameBilling, setSameBilling] = useState(true);
  const isBusiness = forBusiness || user?.accountType === BUYER_TYPES.ENTERPRISE;
  // One key per set of answers, so a retry after a lost reply returns the same booking.
  const attempt = useRef({ body: '', key: '' });

  const loadQuote = useCallback(async () => {
    try {
      const params = new URLSearchParams({ productId, ...(variantId && { variantId }) });
      const res = await apiClient.get<{ quote: PreOrderQuote }>(`${API_ENDPOINTS.PRE_ORDER_QUOTE}?${params}`);
      setQuote(res.quote);
      setLoadError(null);
    } catch (err) {
      setLoadError((err as Error).message || 'This product cannot be pre-ordered right now.');
    }
  }, [productId, variantId]);

  useEffect(() => { if (isAuthenticated) loadQuote(); }, [isAuthenticated, loadQuote]);

  // Company details already on the account; the customer can still change them.
  useEffect(() => {
    if (!user) return;
    setAddress((a) => (a.fullName ? a : { ...a, fullName: user.name || '' }));
    if (user.business) setBusiness((b) => (b.gstin ? b : { ...b, legalName: user.business!.legalName || '', gstin: user.business!.gstin || '' }));
  }, [user]);

  const problem = (): string | null => {
    for (const [field, name] of VEHICLE_FIELDS) if (!vehicle[field].trim()) return `Enter your vehicle's ${name.toLowerCase()}.`;
    if (!/^\d{4}$/.test(vehicle.year.trim())) return 'Enter the year your vehicle was made, e.g. 2025.';
    if (!vehicle.modifications.trim()) return 'Tell us about any changes made to your vehicle, or write "None".';
    const wrongAddress = firstAddressError(validateCheckoutAddress(address));
    if (wrongAddress) return wrongAddress;
    const wrongBusiness = enterpriseBlockError({
      isEnterprise: isBusiness, legalName: business.legalName, gstin: business.gstin, billingSameAsShipping: sameBilling,
      billing: business,
      shipping: { line1: address.street, city: address.city, postalCode: address.postalCode, state: address.state },
    });
    if (wrongBusiness) return wrongBusiness;
    return accepted ? null : 'Please read and accept the Pre-Order Terms to book.';
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quote || sending) return;
    const wrong = problem();
    setError(wrong);
    if (wrong) { toast.error(wrong); return; }

    const street = [address.houseNumber.trim(), address.street.trim()].join(', ');
    const body = {
      productId,
      ...(variantId && { variantId }),
      shownPrice: quote.price,
      termsVersion: CURRENT_PREORDER_TERMS_VERSION,
      acceptPreOrderTerms: accepted,
      vehicle: { ...vehicle, year: Number(vehicle.year) },
      shippingAddress: {
        fullName: address.fullName, phone: address.phone, houseNumber: address.houseNumber, addressLine1: address.street,
        ...(address.landmark.trim() && { landmark: address.landmark }),
        city: address.city, state: address.state, postalCode: address.postalCode, country: 'India',
      },
      buyer: isBusiness
        ? {
          type: BUYER_TYPES.ENTERPRISE,
          legalName: business.legalName.trim(),
          gstin: normalizeGstin(business.gstin),
          billingAddress: sameBilling
            ? { addressLine1: street, city: address.city, postalCode: address.postalCode, phone: address.phone }
            : { addressLine1: business.line1.trim(), city: business.city.trim(), postalCode: business.postalCode.trim(), phone: address.phone },
        }
        : { type: BUYER_TYPES.INDIVIDUAL },
    };
    const fingerprint = JSON.stringify(body);
    if (attempt.current.body !== fingerprint) attempt.current = { body: fingerprint, key: randomKey() };

    setSending(true);
    try {
      const { booking } = await apiClient.post<{ booking: { orderId: string; payUrl: string | null } }>(
        API_ENDPOINTS.PRE_ORDERS, body, { headers: { 'Idempotency-Key': attempt.current.key } },
      );
      // The order page polls for the confirmation when the customer comes back.
      try { sessionStorage.setItem(`awaitingPaymentConfirmation:${booking.orderId}`, String(Date.now())); } catch { /* unavailable */ }
      window.location.assign(booking.payUrl || `/orders/${booking.orderId}`);
    } catch (err) {
      const message = (err as Error).message || 'We could not make the booking. Nothing was charged.';
      setError(message);
      toast.error(message);
      setSending(false);
      // The price may have changed: show the new one, and make them look at it again.
      setAccepted(false);
      loadQuote();
    }
  };

  if (loadError) {
    return (
      <div className="min-h-[60vh] bg-obsidian-deep py-16 text-center font-display text-ink">
        <p className="mb-4">{loadError}</p>
        <Link href={`/products/${slug}`} className="underline">Back to the product</Link>
      </div>
    );
  }
  if (!quote) return <div className="min-h-[60vh] bg-obsidian-deep py-16 text-center font-display text-ink-muted">Loading…</div>;

  const gstin = checkGstin(business.gstin);
  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      <form onSubmit={submit} noValidate className="mx-auto max-w-3xl space-y-6 px-4">
        <div>
          <h1 className="font-display text-2xl text-ink">Pre-order {quote.product.name}</h1>
          {quote.variant && <p className="font-display text-ink-muted">{quote.variant.label}</p>}
        </div>

        <section className={card} aria-label="Price">
          <dl className="space-y-2 font-display text-sm text-ink/80">
            <div className="flex justify-between"><dt>Price, GST included</dt><dd>{formatCurrency(quote.price)}</dd></div>
            <div className="flex justify-between text-base font-bold text-ink"><dt>Token to pay now ({quote.tokenPercent}%)</dt><dd>{formatCurrency(quote.token)}</dd></div>
            <div className="flex justify-between"><dt>Balance before dispatch</dt><dd>{formatCurrency(quote.balance)}</dd></div>
          </dl>
          <p className="mt-3 font-display text-xs text-ink-muted">Freight, insurance and handling are billed at actual cost with the balance. Coupons do not apply to pre-orders.</p>
        </section>

        <section className={card}>
          <h2 className={title}>Your vehicle</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {VEHICLE_FIELDS.map(([field, name, example]) => (
              <div key={field}>
                <label htmlFor={`v-${field}`} className={label}>{name}</label>
                <input
                  id={`v-${field}`} className={input} value={vehicle[field]} placeholder={`e.g. ${example}`}
                  maxLength={field === 'year' ? 4 : 60} inputMode={field === 'year' ? 'numeric' : undefined}
                  onChange={(e) => setVehicle({ ...vehicle, [field]: e.target.value })}
                />
              </div>
            ))}
            <div className="sm:col-span-2">
              <label htmlFor="v-mods" className={label}>Changes made to the vehicle</label>
              <textarea
                id="v-mods" rows={2} maxLength={500} className={input} value={vehicle.modifications}
                placeholder={'Lift kit, larger tyres, bumper… or write "None"'}
                onChange={(e) => setVehicle({ ...vehicle, modifications: e.target.value })}
              />
            </div>
          </div>
        </section>

        <section className={card}>
          <h2 className={title}>Delivery address</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <StreetFields
              value={{ houseNumber: address.houseNumber, addressLine1: address.street, landmark: address.landmark }}
              onChange={(field, v) => setAddress({ ...address, [field === 'addressLine1' ? 'street' : field]: v })}
              inputClassName={input} labelClassName={label} idPrefix="pre-order"
            />
            {PLACE_FIELDS.map(([field, name, autoComplete]) => (
              <div key={field}>
                <label htmlFor={`a-${field}`} className={label}>{name}</label>
                <input
                  id={`a-${field}`} className={input} value={address[field]} autoComplete={autoComplete}
                  inputMode={field === 'phone' || field === 'postalCode' ? 'numeric' : undefined}
                  onChange={(e) => setAddress({ ...address, [field]: e.target.value })}
                />
              </div>
            ))}
          </div>
        </section>

        <section className={card}>
          <h2 className={title}>Business purchase</h2>
          {user?.accountType !== BUYER_TYPES.ENTERPRISE && (
            <label className="flex items-center gap-2 font-display text-sm text-ink/80">
              <input type="checkbox" checked={forBusiness} onChange={(e) => setForBusiness(e.target.checked)} />
              I am buying for a business with a GSTIN
            </label>
          )}
          {isBusiness && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="b-name" className={label}>Registered legal name</label>
                <input id="b-name" className={input} value={business.legalName} onChange={(e) => setBusiness({ ...business, legalName: e.target.value })} />
              </div>
              <div>
                <label htmlFor="b-gstin" className={label}>GSTIN</label>
                <input id="b-gstin" className={input} maxLength={20} value={business.gstin} onChange={(e) => setBusiness({ ...business, gstin: e.target.value.toUpperCase() })} />
                {business.gstin && <p className="mt-1 text-xs text-ink-muted">{gstin.valid ? `Registered in ${gstin.state}` : gstin.message}</p>}
              </div>
              <label className="flex items-center gap-2 font-display text-sm text-ink/80 sm:col-span-2">
                <input type="checkbox" checked={sameBilling} onChange={(e) => setSameBilling(e.target.checked)} />
                Billing address is the same as the delivery address
              </label>
              {!sameBilling && ([['line1', 'Billing address'], ['city', 'Billing city'], ['postalCode', 'Billing PIN code']] as const).map(([field, name]) => (
                <div key={field}>
                  <label htmlFor={`b-${field}`} className={label}>{name}</label>
                  <input id={`b-${field}`} className={input} value={business[field]} onChange={(e) => setBusiness({ ...business, [field]: e.target.value })} />
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={card}>
          <h2 className={title}>Please read before you book</h2>
          <p className="font-display text-sm leading-relaxed text-ink/70"><BoldText text={PREORDER_CONSENT} /></p>
          <p className="mt-3 font-display text-sm">
            <Link href={PREORDER_TERMS_PATH} target="_blank" className="text-ink underline">Read the full Pre-Order Terms</Link>
          </p>
          <label className="mt-4 flex items-start gap-3 font-display text-sm font-bold text-ink">
            <input type="checkbox" className="mt-1" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            {PREORDER_CHECKBOX_LABEL}
          </label>
        </section>

        {error && <p role="alert" className="font-display text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={sending} className="w-full rounded-full bg-gold px-6 py-4 font-display font-bold text-white disabled:opacity-50">
          {sending ? 'Opening the payment page…' : `Pay the ${formatCurrency(quote.token)} token`}
        </button>
      </form>
    </div>
  );
}
