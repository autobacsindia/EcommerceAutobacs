'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Loader2, Minus, Plus, Search, Trash2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { deepDiscountLines, deepDiscountWarning, isDeepDiscount } from './offerGuard';
import { discountRuleProblem, errorMessage, leadHref, percentText, previewDiscount, rupees, type Quotation, type QuoteLead, type QuoteLeadKind, type SalesOrder, type SalesProduct } from './types';
import { altMobileProblem, mobileProblem, normalizeMobile } from './phone';
import ProductLink from '@/components/staff/ProductLink';
import StreetFields from '@/components/address/StreetFields';
import { firstAddressProblem } from '@/lib/deliveryAddress';

type Line = {
  key: string;
  /**
   * A custom item: not in the catalogue, named and priced by the salesperson.
   * It has no product, no list price and no stock check — `offer` IS its price.
   */
  custom?: boolean;
  productId: string;
  variantId: string | null;
  name: string;
  image: string;
  /** Catalogue price at the time it was picked — the server re-checks it. */
  listPrice: number;
  quantity: number;
  /** What the rep typed; empty = full price. */
  offer: string;
};

const REOPEN_CONFIRM = 'The client already accepted this quotation. Saving cancels its unpaid order and the payment links already sent, '
  + 'and the quotation goes back to "waiting for the client". Continue?';

const EMPTY_CUSTOMER = { name: '', email: '', phone: '', alternatePhone: '' };
const EMPTY_ADDRESS = { houseNumber: '', addressLine1: '', landmark: '', addressLine2: '', city: '', state: '', postalCode: '' };

/** GET /staff/sales/leads/:kind/:id/quote-prefill — what a lead already holds. Never a price. */
type LeadPrefill = {
  lead: QuoteLead;
  prefill: { customer: { name: string; phone: string; email: string }; city: string; vehicle: string; notes: string; missing: string[] };
};
const MISSING_LABEL: Record<string, string> = { name: 'name', phone: 'mobile number', city: 'city' };

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-medium text-gray-700';

/** Debounce a fast-changing value (search box). */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const lineOffer = (l: Line) => {
  // A custom item has no catalogue price to fall back on: empty means "no price yet".
  const n = l.offer.trim() === '' ? (l.custom ? NaN : l.listPrice) : Number(l.offer);
  return Number.isFinite(n) ? n : NaN;
};

let customSeq = 0;

/**
 * Sales member raises an order for a customer on the phone / WhatsApp.
 *
 * Prices shown here are a preview: the server re-prices every catalogue line and
 * only accepts an offer between ₹1 and that price, so nothing typed here can raise
 * or zero a catalogue price. A custom item (not in the catalogue) is priced by the
 * seller — the server still requires a name and at least ₹1.
 */
export default function NewSalesOrderForm({
  fromOrderId = null,
  fromLead = null,
  quotation = null,
  payFirst = false,
}: {
  fromOrderId?: string | null;
  /** "Make a quote" on a lead: start from what the lead holds, and link the quotation to it. */
  fromLead?: { kind: QuoteLeadKind; id: string } | null;
  /** Editing this quotation (saves a new version) instead of creating one. */
  quotation?: Quotation | null;
  /**
   * "Payment first": the customer is ready to pay now. The quotation is created
   * and accepted in one go (same pricing and checks), and the order page opens
   * on the payment details form.
   */
  payFirst?: boolean;
} = {}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const editing = !!quotation;
  // A Carkart buyer orders in bulk; the server allows the larger quantity only on their quotations.
  const bulk = !!quotation?.partner;
  const maxQuantity = bulk ? 10000 : 100;
  const [customer, setCustomer] = useState(() => (quotation
    ? { name: quotation.customer.name, email: quotation.customer.email || '', phone: quotation.customer.phone, alternatePhone: quotation.customer.alternatePhone || '' }
    : EMPTY_CUSTOMER));
  // "Order updates on WhatsApp": ticked by default (owner decision, 2026-11). Staff
  // ask the customer and untick it if they say no. Stored on the quotation and carried
  // onto the order as the consent record.
  const [whatsappOptIn, setWhatsappOptIn] = useState<boolean>(() => quotation?.customer.whatsappOptIn ?? true);
  const [address, setAddress] = useState(() => {
    const a = quotation?.shippingAddress;
    return a
      ? { houseNumber: a.houseNumber || '', addressLine1: a.addressLine1 || '', landmark: a.landmark || '', addressLine2: a.addressLine2 || '', city: a.city || '', state: a.state || '', postalCode: a.postalCode || '' }
      : EMPTY_ADDRESS;
  });
  // "New order for this customer": start from an earlier order's customer and
  // address (read from the server by id — no personal details in the URL).
  const [repeatOf, setRepeatOf] = useState<string | null>(null);
  const prefilled = useRef(false);
  const source = useQuery({
    queryKey: ['staff', 'sales-order', fromOrderId],
    queryFn: () => apiClient.get<{ order: SalesOrder }>(`/staff/sales/orders/${encodeURIComponent(fromOrderId || '')}`),
    enabled: !!fromOrderId,
    staleTime: 60_000,
  });
  useEffect(() => {
    const o = source.data?.order;
    if (!o || prefilled.current) return;
    prefilled.current = true;
    setCustomer({ name: o.customer.name || '', email: o.customer.email || '', phone: o.customer.phone || '', alternatePhone: o.customer.alternatePhone || '' });
    const a = o.shippingAddress || {};
    setAddress({
      houseNumber: a.houseNumber || '', addressLine1: a.addressLine1 || '', landmark: a.landmark || '', addressLine2: a.addressLine2 || '',
      city: a.city || '', state: a.state || '', postalCode: a.postalCode || '',
    });
    setRepeatOf(o.orderNumber);
  }, [source.data]);
  const [lines, setLines] = useState<Line[]>(() => (quotation?.items || []).map((l, i) => (l.custom
    ? { key: `custom:q${i}`, custom: true, productId: '', variantId: null, name: l.name, image: '', listPrice: 0, quantity: l.quantity, offer: String(l.price) }
    : {
      key: `${l.product}:${l.variantId || ''}`,
      productId: l.product || '',
      variantId: l.variantId,
      name: l.variantLabel ? `${l.name} — ${l.variantLabel}` : l.name,
      image: l.image,
      // Stored only when marked down; otherwise the line was quoted at list.
      listPrice: l.listPrice ?? l.price,
      quantity: l.quantity,
      offer: l.listPrice ? String(l.price) : '',
    })));
  const [notes, setNotes] = useState(quotation?.notes || '');
  // From a lead: name, phone, e-mail, city and a note (vehicle / what they asked about).
  // The server checks this seller may quote the lead; no price ever comes from here.
  const leadSource = useQuery({
    queryKey: staffKeys.leadQuotePrefill(fromLead?.kind ?? '', fromLead?.id ?? ''),
    queryFn: () => apiClient.get<LeadPrefill>(`/staff/sales/leads/${fromLead!.kind}/${encodeURIComponent(fromLead!.id)}/quote-prefill`),
    enabled: !!fromLead && !editing,
    staleTime: 60_000,
    retry: false,
  });
  const leadPrefilled = useRef(false);
  useEffect(() => {
    const d = leadSource.data;
    if (!d || leadPrefilled.current) return;
    leadPrefilled.current = true;
    const p = d.prefill;
    setCustomer((c) => ({ ...c, name: c.name || p.customer.name, phone: c.phone || p.customer.phone, email: c.email || p.customer.email }));
    if (p.city) setAddress((a) => ({ ...a, city: a.city || p.city }));
    if (p.notes) setNotes((n) => n || p.notes);
  }, [leadSource.data]);
  const fromLeadInfo = editing ? null : (leadSource.data?.lead ?? null);
  // % off the whole quotation. Only the percent and the reason are sent; the
  // server computes the rupee amount and the total.
  const [discountPercent, setDiscountPercent] = useState(quotation?.discount ? String(quotation.discount.percent) : '');
  const [discountReason, setDiscountReason] = useState(quotation?.discount?.reason || '');
  // B2B or B2C (owner 2026-11-25). A new quotation starts with neither, so GTM
  // must choose. B2B = a business with a GSTIN: a B2B price may be set on each
  // item (owner 2026-11-28) but no % discount on the total (the server refuses
  // it too), and ship before payment becomes possible once accounts approves.
  const [saleType, setSaleType] = useState<'' | 'b2b' | 'b2c'>(() => (quotation
    ? (quotation.buyer?.type === 'enterprise' ? 'b2b' : 'b2c')
    : ''));
  const isB2B = saleType === 'b2b';
  const [company, setCompany] = useState(() => ({
    legalName: quotation?.buyer?.legalName || '',
    gstin: quotation?.buyer?.gstin || '',
  }));
  const savedBilling = quotation?.buyer?.billingAddress;
  // Bill-to for the tax invoice: the delivery address unless it is different.
  const [billingSame, setBillingSame] = useState(() => !savedBilling
    || (savedBilling.addressLine1 === quotation?.shippingAddress?.addressLine1 && savedBilling.postalCode === quotation?.shippingAddress?.postalCode));
  const [billing, setBilling] = useState(() => ({
    addressLine1: savedBilling?.addressLine1 || '', addressLine2: savedBilling?.addressLine2 || '',
    city: savedBilling?.city || '', postalCode: savedBilling?.postalCode || '',
  }));
  /** B2B keeps the item prices typed so far but gets no discount on the total. */
  function chooseType(t: 'b2b' | 'b2c') {
    setSaleType(t);
    if (t === 'b2b') {
      setDiscountPercent('');
      setDiscountReason('');
    }
  }
  // Editing a quotation the customer already accepted (nothing paid yet).
  const reopening = quotation?.status === 'accepted';
  const needsNotPaidCheck = reopening && !!quotation?.editAfterAccept?.payDetailsShared;
  const [confirmNotPaid, setConfirmNotPaid] = useState(false);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const term = useDebounced(q.trim(), 300);

  const search = useQuery({
    queryKey: staffKeys.salesProducts(term),
    queryFn: () => apiClient.get<{ products: SalesProduct[] }>(`/staff/sales/products?q=${encodeURIComponent(term)}`),
    enabled: term.length >= 2,
    staleTime: 30_000,
  });

  function addLine(p: SalesProduct, v?: SalesProduct['variants'][number]) {
    const key = `${p.id}:${v?.id || ''}`;
    setLines((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) return prev.map((l) => (l.key === key ? { ...l, quantity: Math.min(maxQuantity, l.quantity + 1) } : l));
      return [...prev, {
        key,
        productId: p.id,
        variantId: v?.id || null,
        name: v ? `${p.name} — ${v.label}` : p.name,
        image: p.image,
        listPrice: v ? v.price : p.price,
        quantity: 1,
        offer: '',
      }];
    });
    setQ('');
  }

  /** An item that isn't in the catalogue — starts with whatever was typed in the search box. */
  function addCustomLine(name = '') {
    customSeq += 1;
    setLines((prev) => [...prev, {
      key: `custom:${Date.now()}:${customSeq}`,
      custom: true,
      productId: '',
      variantId: null,
      name: name.trim().slice(0, 150),
      image: '',
      listPrice: 0,
      quantity: 1,
      offer: '',
    }]);
    setQ('');
  }

  const update = (key: string, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /**
   * Move one line up (-1) or down (+1).
   *
   * Takes the INDEX rather than the key because the buttons already know their
   * position and the array is the order — the quotation PDF prints these lines
   * exactly as they sit here. Guarded at both ends so a click on a disabled
   * edge button (or a double-click that races the re-render) cannot wrap an
   * item from the top of the list to the bottom.
   */
  const moveLine = (index: number, direction: -1 | 1) =>
    setLines((prev) => {
      const to = index + direction;
      if (index < 0 || index >= prev.length || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });

  const lineProblem = (l: Line) => {
    const o = lineOffer(l);
    if (l.custom) {
      if (l.name.trim().length < 2) return 'Name this item';
      if (!Number.isFinite(o) || o < 1) return 'Enter the price (at least ₹1)';
      return '';
    }
    if (!Number.isFinite(o) || o < 1) return 'Offer must be at least ₹1';
    if (o > l.listPrice) return `Can't be more than ${rupees(l.listPrice)}`;
    return '';
  };

  // A custom item is "full price" at its own price: it has no catalogue price to save against.
  const priceOf = (l: Line) => (lineProblem(l) ? (l.custom ? 0 : l.listPrice) : lineOffer(l));
  const fullTotal = lines.reduce((s, l) => s + (l.custom ? priceOf(l) : l.listPrice) * l.quantity, 0);
  const total = lines.reduce((s, l) => s + priceOf(l) * l.quantity, 0);
  const phoneProblem = mobileProblem(customer.phone);
  const [phoneTouched, setPhoneTouched] = useState(false);
  const [showAddrErrors, setShowAddrErrors] = useState(false);
  const altPhoneProblem = altMobileProblem(customer.alternatePhone, customer.phone);
  const [altPhoneTouched, setAltPhoneTouched] = useState(false);
  const saving = Math.max(0, fullTotal - total);
  const hasProblem = lines.some((l) => lineProblem(l));
  const percent = discountPercent.trim() === '' ? 0 : Number(discountPercent);
  const discountProblem = discountRuleProblem(discountPercent, discountReason);
  const preview = previewDiscount(total, discountProblem ? 0 : percent);

  const create = useMutation({
    mutationFn: async (): Promise<{ quotation: Quotation; orderId?: string }> => {
      const body = {
      customer: {
        name: customer.name.trim(), email: customer.email.trim(), phone: normalizeMobile(customer.phone),
        alternatePhone: customer.alternatePhone.trim() ? normalizeMobile(customer.alternatePhone) : '',
        whatsappOptIn,
      },
      shippingAddress: { ...address, fullName: customer.name.trim(), phone: normalizeMobile(customer.phone) },
      items: lines.map((l) => (l.custom
        ? { custom: true, name: l.name.trim(), quantity: l.quantity, price: Number(l.offer) }
        : {
          product: l.productId,
          variantId: l.variantId,
          quantity: l.quantity,
          offerPrice: l.offer.trim() === '' ? null : Number(l.offer),
        })),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      discount: !isB2B && percent > 0 ? { percent, reason: discountReason.trim() } : null,
      buyer: isB2B
        ? {
          type: 'enterprise',
          legalName: company.legalName.trim(),
          gstin: company.gstin.trim().toUpperCase(),
          billingAddress: billingSame
            // A bill-to has no house-number field: fold it into line 1.
            ? { addressLine1: [address.houseNumber.trim(), address.addressLine1.trim()].filter(Boolean).join(', '), addressLine2: address.addressLine2, city: address.city, postalCode: address.postalCode }
            : billing,
        }
        : { type: 'individual' },
      ...(reopening && needsNotPaidCheck ? { confirmNotPaid } : {}),
      // Only a lead the server just let this seller prefill from; it checks again on save.
      ...(fromLeadInfo ? { lead: { kind: fromLeadInfo.kind, id: fromLeadInfo.id } } : {}),
      };
      if (editing) return apiClient.put<{ quotation: Quotation }>(`/staff/sales/quotations/${quotation!.id}`, body);
      const created = await apiClient.post<{ quotation: Quotation }>('/staff/sales/quotations', body);
      if (!payFirst) return created;
      try {
        const accepted = await apiClient.post<{ orderId: string }>(`/staff/sales/quotations/${encodeURIComponent(created.quotation.id)}/accept`, {});
        return { quotation: created.quotation, orderId: accepted.orderId };
      } catch (err) {
        // The quotation exists; send them to it with the reason, rather than lose it.
        throw Object.assign(new Error('accept failed'), { quotationId: created.quotation.id, cause: err });
      }
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: staffKeys.quotations() });
      queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
      // The lead's history now has "Quotation made".
      if (fromLeadInfo) queryClient.invalidateQueries({ queryKey: fromLeadInfo.kind === 'meta' ? staffKeys.metaLeads() : staffKeys.leads() });
      router.push(res.orderId ? `/team/sales/orders/${res.orderId}?pay=details` : `/team/sales/quotations/${res.quotation.id}`);
    },
    onError: (e) => {
      const stuck = (e as { quotationId?: string; cause?: unknown }).quotationId;
      if (stuck) {
        setError(`Saved as a quotation, but the order could not be created: ${errorMessage((e as { cause?: unknown }).cause, 'please try again')} Open Quotations to accept it.`);
        return;
      }
      setError(errorMessage(e, editing ? 'Could not save the quotation. Please try again.' : 'Could not create the quotation. Please try again.'));
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!saleType) { setError('Choose B2B (business) or B2C (retail customer).'); return; }
    if (isB2B && company.legalName.trim().length < 2) { setError('B2B: enter the company name.'); return; }
    if (isB2B && !/^[0-9A-Za-z]{15}$/.test(company.gstin.trim())) { setError('B2B: enter the 15-character GSTIN.'); return; }
    if (phoneProblem) { setPhoneTouched(true); setError(`Mobile number: ${phoneProblem}.`); return; }
    if (altPhoneProblem) { setAltPhoneTouched(true); setError(`Alternative phone number: ${altPhoneProblem}.`); return; }
    // Same rule as the server (lib/deliveryAddress.ts ↔ utils/deliveryAddress.js).
    // An old quotation without a house number must have it added here.
    // Landmark is optional on a quotation (owner, 2026-12-10).
    const addrProblem = firstAddressProblem(address, { landmarkOptional: true });
    if (addrProblem) { setShowAddrErrors(true); setError(`Delivery address: ${addrProblem}`); return; }
    if (lines.length === 0) { setError('Add at least one product.'); return; }
    if (hasProblem) { setError('Fix the items marked in red.'); return; }
    if (!isB2B && discountProblem) { setError(`Discount: ${discountProblem}`); return; }
    if (needsNotPaidCheck && !confirmNotPaid) { setError('Tick the box to confirm the customer has not paid yet.'); return; }
    // Last stop before a real, payable order: a price under half the catalogue
    // one is far more often a dropped zero than a deal (see offerGuard).
    // Custom items have no catalogue price to compare with.
    const suspicious = deepDiscountLines(lines.filter((l) => !l.custom).map((l) => ({ ...l, offer: lineOffer(l) })));
    if (suspicious.length > 0 && !window.confirm(deepDiscountWarning(suspicious, rupees))) return;
    if (reopening && !window.confirm(REOPEN_CONFIRM)) return;
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {repeatOf && (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
          Same customer as order {repeatOf}. Check their details below, then add the items for this quotation.
        </p>
      )}
      {fromLeadInfo && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
          <p>
            From lead:{' '}
            <a href={leadHref(fromLeadInfo.kind, fromLeadInfo.id)} className="font-semibold underline">{fromLeadInfo.name}</a>
            . Their details are filled in below — check them, then add the products. Prices come from the catalogue as usual.
          </p>
          {leadSource.data!.prefill.missing.length > 0 && (
            <p className="mt-1 text-amber-800">
              The lead has no {leadSource.data!.prefill.missing.map((m) => MISSING_LABEL[m] ?? m).join(', ')} — ask the customer.
            </p>
          )}
        </div>
      )}
      {fromLead && !editing && leadSource.isError && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert">
          {errorMessage(leadSource.error, 'Could not load that lead.')} You can still make a quotation without it.
        </p>
      )}
      {fromOrderId && source.isError && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert">
          Couldn&apos;t load that customer — fill in their details below.
        </p>
      )}
      {reopening && (
        <div role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">The client already accepted this quotation.</p>
          <p>
            Saving cancels its unpaid order and every payment link already sent, so the old amount can no longer be paid.
            The quotation goes back to “waiting for the client” as a new version — share it again and accept it when they agree.
          </p>
          {needsNotPaidCheck && (
            <label className="mt-2 flex items-start gap-2 font-medium">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmNotPaid} onChange={(e) => setConfirmNotPaid(e.target.checked)} />
              The customer has our bank / GPay QR details. I checked with them that they have not paid yet.
            </label>
          )}
        </div>
      )}
      {/* B2B or B2C */}
      <section className="rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="sale-type-h">
        <h2 id="sale-type-h" className="mb-1 text-sm font-semibold text-gray-900">B2B or B2C?</h2>
        <p className="mb-3 text-xs text-gray-500">Accounts and the admin see this on the order, and accounts approves it with a note.</p>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="B2B or B2C">
          <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${saleType === 'b2c' ? 'border-teal-500 bg-teal-50' : 'border-gray-300'}`}>
            <input type="radio" name="sale-type" className="mt-0.5" checked={saleType === 'b2c'} onChange={() => chooseType('b2c')} />
            <span><span className="font-semibold">B2C — retail customer</span><br /><span className="text-xs text-gray-600">Offers allowed (Black Friday, festival offers, discounts). Ship before payment is possible once accounts approves the order as B2C.</span></span>
          </label>
          <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${saleType === 'b2b' ? 'border-indigo-500 bg-indigo-50' : 'border-gray-300'}`}>
            <input type="radio" name="sale-type" className="mt-0.5" checked={saleType === 'b2b'} onChange={() => chooseType('b2b')} />
            <span><span className="font-semibold">B2B — business</span><br /><span className="text-xs text-gray-600">Set a B2B price on each item (no % discount on the total). Needs company name + GSTIN. Ship before payment possible after accounts approves.</span></span>
          </label>
        </div>
        {isB2B && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="b2b-name">Company name (as on GST registration)</label>
              <input id="b2b-name" className={input} required minLength={2} maxLength={200} value={company.legalName}
                onChange={(e) => setCompany({ ...company, legalName: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="b2b-gstin">GSTIN</label>
              <input id="b2b-gstin" className={`${input} uppercase`} required maxLength={15} placeholder="32ABCDE1234F1Z5" value={company.gstin}
                onChange={(e) => setCompany({ ...company, gstin: e.target.value.replace(/\s/g, '').toUpperCase() })} />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-gray-700 sm:col-span-2">
              <input type="checkbox" className="h-4 w-4" checked={billingSame} onChange={(e) => setBillingSame(e.target.checked)} />
              Bill to the delivery address
            </label>
            {!billingSame && (
              <>
                <div className="sm:col-span-2">
                  <label className={label} htmlFor="b2b-bill1">Billing address</label>
                  <input id="b2b-bill1" className={input} required maxLength={200} value={billing.addressLine1}
                    onChange={(e) => setBilling({ ...billing, addressLine1: e.target.value })} />
                </div>
                <div>
                  <label className={label} htmlFor="b2b-billcity">Billing city</label>
                  <input id="b2b-billcity" className={input} required maxLength={80} value={billing.city}
                    onChange={(e) => setBilling({ ...billing, city: e.target.value })} />
                </div>
                <div>
                  <label className={label} htmlFor="b2b-billpin">Billing PIN code</label>
                  <input id="b2b-billpin" className={input} required inputMode="numeric" maxLength={6} value={billing.postalCode}
                    onChange={(e) => setBilling({ ...billing, postalCode: e.target.value.replace(/\D/g, '') })} />
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {/* Customer */}
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-gray-900">Customer</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={label} htmlFor="c-name">Name</label>
            <input id="c-name" className={input} required minLength={2} maxLength={100} value={customer.name}
              onChange={(e) => setCustomer({ ...customer, name: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="c-phone">Mobile (WhatsApp)</label>
            <input id="c-phone" className={`${input} ${phoneTouched && phoneProblem ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : ''}`}
              required inputMode="tel" autoComplete="tel" placeholder="98765 43210" maxLength={16} value={customer.phone}
              aria-invalid={phoneTouched && !!phoneProblem} aria-describedby="c-phone-hint"
              onBlur={() => setPhoneTouched(true)}
              // Digits, spaces, dashes and a leading + only.
              onChange={(e) => setCustomer({ ...customer, phone: e.target.value.replace(/[^\d\s+\-]/g, '') })} />
            <p id="c-phone-hint" className={`mt-1 text-xs ${phoneTouched && phoneProblem ? 'text-red-600' : 'text-gray-500'}`}>
              {phoneTouched && phoneProblem ? phoneProblem : '10-digit mobile, e.g. 98765 43210'}
            </p>
          </div>
          <div>
            <label className={label} htmlFor="c-email">Email (optional)</label>
            <input id="c-email" type="email" className={input} value={customer.email} placeholder="Leave empty if they have none"
              onChange={(e) => setCustomer({ ...customer, email: e.target.value })} />
            {!customer.email.trim() && (
              <p className="mt-1 text-xs text-gray-500">No email: payment links will go by SMS — share them on WhatsApp too.</p>
            )}
          </div>
          <div>
            <label className={label} htmlFor="c-alt-phone">Alternative phone number (optional)</label>
            <input id="c-alt-phone" className={`${input} ${altPhoneTouched && altPhoneProblem ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : ''}`}
              inputMode="tel" autoComplete="off" placeholder="Another number to call" maxLength={16} value={customer.alternatePhone}
              aria-invalid={altPhoneTouched && !!altPhoneProblem} aria-describedby="c-alt-phone-hint"
              onBlur={() => setAltPhoneTouched(true)}
              onChange={(e) => setCustomer({ ...customer, alternatePhone: e.target.value.replace(/[^\d\s+\-]/g, '') })} />
            <p id="c-alt-phone-hint" className={`mt-1 text-xs ${altPhoneTouched && altPhoneProblem ? 'text-red-600' : 'text-gray-500'}`}>
              {altPhoneTouched && altPhoneProblem ? altPhoneProblem : 'For delivery to call if the main number doesn’t answer'}
            </p>
          </div>
          <div className="sm:col-span-3">
            <label className="flex items-start gap-2 text-sm text-gray-800 cursor-pointer">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)} aria-describedby="c-whatsapp-hint" />
              <span>Send order updates on WhatsApp to the mobile number</span>
            </label>
            <p id="c-whatsapp-hint" className="mt-1 pl-6 text-xs text-gray-500">
              Ask the customer first. Untick if they say no — they will still get emails.
            </p>
          </div>
        </div>
      </section>

      {/* Delivery address */}
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-gray-900">Delivery address</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <StreetFields idPrefix="a" value={address} showErrors={showAddrErrors} inputClassName={input} labelClassName={label} landmarkOptional
            onChange={(field, v) => setAddress({ ...address, [field]: v })} />
          {/* Older quotations kept area / landmark here; shown only when filled. */}
          {address.addressLine2 && (
            <div className="sm:col-span-2">
              <label className={label} htmlFor="a-2">Address line 2</label>
              <input id="a-2" className={input} maxLength={200} value={address.addressLine2}
                onChange={(e) => setAddress({ ...address, addressLine2: e.target.value })} />
            </div>
          )}
          <div>
            <label className={label} htmlFor="a-city">City</label>
            <input id="a-city" className={input} required minLength={2} value={address.city}
              onChange={(e) => setAddress({ ...address, city: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={label} htmlFor="a-state">State</label>
              <input id="a-state" className={input} required minLength={2} value={address.state}
                onChange={(e) => setAddress({ ...address, state: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="a-pin">PIN code</label>
              <input id="a-pin" className={input} required inputMode="numeric" pattern="\d{6}" title="6-digit PIN code" value={address.postalCode}
                onChange={(e) => setAddress({ ...address, postalCode: e.target.value })} />
            </div>
          </div>
        </div>
      </section>

      {/* Products */}
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-gray-900">Products</h2>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            aria-label="Search products"
            className={`${input} pl-9`}
            placeholder="Search by product name or SKU"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {term.length >= 2 && q.trim().length >= 2 && (
            <div className="absolute z-10 mt-1 max-h-96 w-full overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
              {/* Not in the catalogue? Sell it anyway as a custom item with its own price. */}
              <button
                type="button"
                onClick={() => addCustomLine(q)}
                className="flex w-full items-center gap-2 border-b border-gray-100 bg-emerald-50 px-3 py-2.5 text-left text-sm text-emerald-900 hover:bg-emerald-100"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">Add <b>&ldquo;{q.trim()}&rdquo;</b> as a custom item</span>
                <span className="shrink-0 text-xs text-emerald-700">you enter the price</span>
              </button>
              {search.isFetching && <p className="flex items-center gap-2 p-3 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Searching…</p>}
              {search.isError && <p className="p-3 text-sm text-red-600">{errorMessage(search.error, 'Search failed.')}</p>}
              {search.data && search.data.products.length === 0 && !search.isFetching && (
                <p className="p-3 text-sm text-gray-500">No products found.</p>
              )}
              {search.data?.products.map((p) => (
                <div key={p.id} className="border-b border-gray-100 p-3 last:border-0">
                  <div className="flex items-center gap-3">
                    <ProductLink product={p.id} decorative>
                      {p.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.image} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                      ) : <div className="h-10 w-10 shrink-0 rounded bg-gray-100" />}
                    </ProductLink>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-gray-900"><ProductLink product={p.id}>{p.name}</ProductLink></p>
                      <p className="text-xs text-gray-500">{p.sku}</p>
                    </div>
                    {p.variants.length === 0 && (
                      p.available ? (
                        <button type="button" onClick={() => addLine(p)} className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">
                          Add · {rupees(p.price)}
                        </button>
                      ) : <span className="shrink-0 text-xs font-medium text-red-600">Out of stock</span>
                    )}
                  </div>
                  {p.variants.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2 pl-13">
                      {p.variants.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          disabled={!v.available}
                          onClick={() => addLine(p, v)}
                          className="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-800 hover:border-blue-500 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {v.label} · {v.available ? rupees(v.price) : 'Out of stock'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <button type="button" onClick={() => addCustomLine()} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-900">
          <Plus className="h-4 w-4" /> Custom item (not in the catalogue)
        </button>

        {lines.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
            Search above and add the products the customer wants — or add a custom item and type its price.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-gray-100">
            {lines.map((l, i) => {
              const problem = lineProblem(l);
              const offer = lineOffer(l);
              const deep = !problem && isDeepDiscount(l.listPrice, offer);
              return (
                <li key={l.key} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {/* Custom items have no productId, so ProductLink leaves them as plain text. */}
                    <ProductLink product={l.productId} variantId={l.variantId} decorative>
                      {l.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={l.image} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />
                      ) : <div className="h-12 w-12 shrink-0 rounded bg-gray-100" />}
                    </ProductLink>
                    {l.custom ? (
                      <div className="min-w-0 flex-1">
                        <label className="sr-only" htmlFor={`name-${l.key}`}>Custom item name</label>
                        <input
                          id={`name-${l.key}`}
                          className={`${input} ${l.name.trim().length < 2 ? 'border-red-400' : ''}`}
                          placeholder="What is it? e.g. Fitting labour"
                          maxLength={150}
                          value={l.name}
                          onChange={(e) => update(l.key, { name: e.target.value })}
                        />
                        <p className="mt-1 text-xs text-emerald-700">Custom item · not in the catalogue</p>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900">
                          <ProductLink product={l.productId} variantId={l.variantId}>{l.name}</ProductLink>
                        </p>
                        <p className="text-xs text-gray-500">Price {rupees(l.listPrice)}</p>
                      </div>
                    )}
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="flex items-center rounded-lg border border-gray-300">
                      <button type="button" aria-label="Fewer" className="p-2 text-gray-600 hover:text-gray-900 disabled:opacity-30"
                        disabled={l.quantity <= 1} onClick={() => update(l.key, { quantity: l.quantity - 1 })}>
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      {bulk
                        ? <input type="number" inputMode="numeric" min={1} max={maxQuantity} aria-label={`Quantity for ${l.name}`} value={l.quantity}
                            onChange={(e) => update(l.key, { quantity: Math.min(maxQuantity, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })}
                            className="w-20 border-0 bg-transparent p-1 text-center text-sm font-medium" />
                        : <span className="w-8 text-center text-sm font-medium" aria-label="Quantity">{l.quantity}</span>}
                      <button type="button" aria-label="More" className="p-2 text-gray-600 hover:text-gray-900 disabled:opacity-30"
                        disabled={l.quantity >= maxQuantity} onClick={() => update(l.key, { quantity: l.quantity + 1 })}>
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="w-36">
                      <label className="sr-only" htmlFor={`offer-${l.key}`}>{l.custom ? 'Price' : isB2B ? 'B2B price' : 'Offer price'} for {l.name || 'custom item'}</label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">₹</span>
                        <input
                          id={`offer-${l.key}`}
                          inputMode="decimal"
                          placeholder={l.custom ? 'Price' : String(l.listPrice)}
                          value={l.offer}
                          onChange={(e) => update(l.key, { offer: e.target.value.replace(/[^\d.]/g, '') })}
                          className={`${input} pl-7 ${problem ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : deep ? 'border-amber-400 focus:border-amber-500 focus:ring-amber-100' : ''}`}
                        />
                      </div>
                      <p className={`mt-1 text-xs ${problem ? 'text-red-600' : deep ? 'font-medium text-amber-700' : 'text-gray-500'}`}>
                        {problem
                          || (l.custom ? `Price each · ${rupees(offer * l.quantity)} total` : null)
                          || (deep ? 'Less than half price — check it' : null)
                          || (offer < l.listPrice
                            ? `${isB2B ? 'B2B price' : 'Offer'} · saves ${rupees((l.listPrice - offer) * l.quantity)}`
                            : isB2B ? 'B2B price (optional)' : 'Offer price (optional)')}
                      </p>
                    </div>
                    {/*
                      Reorder: the quotation PDF prints these lines in array order,
                      so moving a row here is what changes what the customer sees.
                      Buttons rather than drag-and-drop — this form is used on a
                      phone mid-call, where a drag fights the page scroll, and
                      buttons are reachable by keyboard and screen reader.
                    */}
                    <div className="flex flex-col">
                      <button
                        type="button"
                        aria-label={`Move ${l.name || 'custom item'} up`}
                        disabled={i === 0}
                        onClick={() => moveLine(i, -1)}
                        className="px-1.5 py-0.5 text-gray-400 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <ChevronUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${l.name || 'custom item'} down`}
                        disabled={i === lines.length - 1}
                        onClick={() => moveLine(i, 1)}
                        className="px-1.5 py-0.5 text-gray-400 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <ChevronDown className="h-4 w-4" />
                      </button>
                    </div>
                    <button type="button" aria-label={`Remove ${l.name || 'custom item'}`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}
                      className="p-2 text-gray-400 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isB2B ? (
        <p className="rounded-xl border border-indigo-200 bg-indigo-50 px-5 py-3 text-xs text-indigo-900" role="note">
          B2B order: no discount on the total. To give this business a better price, type a B2B price on each item above — the customer is billed exactly that. More than 10% below the website price needs the GTM head’s approval.
        </p>
      ) : (
      <section className="rounded-xl border border-gray-200 bg-white p-5" aria-labelledby="discount-h">
        <h2 id="discount-h" className="text-sm font-semibold text-gray-900">Discount on the total (optional)</h2>
        <p className="mb-3 text-xs text-gray-500">A percentage off the whole quotation, after the offer prices. Your name and the reason are shown to the team only; the customer sees “Discount (5%)”.</p>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <div>
            <label className={label} htmlFor="discount-percent">Discount %</label>
            <div className="relative">
              <input id="discount-percent" inputMode="decimal" className={`${input} pr-8`} placeholder="e.g. 5" maxLength={5}
                value={discountPercent} aria-invalid={!!discountProblem && discountPercent.trim() !== ''}
                onChange={(e) => setDiscountPercent(e.target.value.replace(/[^\d.]/g, ''))} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">%</span>
            </div>
          </div>
          <div>
            <label className={label} htmlFor="discount-reason">Reason {percent > 0 ? '' : '(needed with a discount)'}</label>
            <input id="discount-reason" className={input} maxLength={300} value={discountReason}
              placeholder="e.g. Repeat customer, matched a competitor's price"
              required={percent > 0} onChange={(e) => setDiscountReason(e.target.value)} />
          </div>
        </div>
        {discountProblem && (discountPercent.trim() !== '' || discountReason.trim() !== '')
          ? <p className="mt-2 text-xs text-red-600" role="status">{discountProblem}</p>
          : percent > 0 && (
            <p className="mt-2 text-xs text-gray-600" role="status">
              {percentText(percent)} of {rupees(total)} = <span className="font-medium text-green-700">−{rupees(preview.amount)}</span> → customer pays {rupees(preview.total)}
            </p>
          )}
      </section>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <label className={label} htmlFor="notes">Note for the team (optional)</label>
        <textarea id="notes" rows={2} maxLength={1000} className={input} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Fitting at customer's place on Saturday" />
      </section>

      {/* Total + submit */}
      <div className="sticky bottom-0 -mx-4 border-t border-gray-200 bg-white/95 px-4 py-4 backdrop-blur md:static md:mx-0 md:rounded-xl md:border md:px-5">
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs text-gray-500">{payFirst ? 'Amount to pay' : 'Quotation total'}</p>
            <p className="text-2xl font-bold text-gray-900">{rupees(preview.total)}</p>
            {preview.amount > 0 && <p className="text-xs font-medium text-green-700">After {percentText(percent)} discount (−{rupees(preview.amount)} on {rupees(total)})</p>}
            {saving > 0 && <p className="text-xs font-medium text-green-700">Offer saves {rupees(saving)} on {rupees(fullTotal)}</p>}
          </div>
          <button
            type="submit"
            disabled={create.isPending || lines.length === 0}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {editing ? 'Save new version' : payFirst ? 'Create order & add payment details' : 'Create quotation'}
          </button>
        </div>
      </div>
    </form>
  );
}
