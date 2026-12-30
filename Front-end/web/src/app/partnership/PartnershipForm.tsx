'use client';

import { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Send } from 'lucide-react';
import apiClient from '@/lib/api';
import { capture } from '@/lib/analytics';
import { pushToGtm } from '@/lib/gtm';
import { GST_STATE_BY_CODE } from '@/lib/legal/buyerTypes';
import { SUPPORT_PHONE_DISPLAY, SUPPORT_PHONE_TEL } from '@/lib/contactInfo';
import {
  EMPTY_PARTNER_FORM,
  PARTNER_BUSINESS_TYPES,
  PARTNER_LIMITS,
  newSubmissionId,
  validatePartnerForm,
  type PartnerFormErrors,
  type PartnerFormState,
} from '@/lib/partnership';
import useIsMounted from '@/lib/hooks/useIsMounted';

/**
 * The partnership application form — the only client component on /partnership.
 *
 * Double submits: the button is disabled while a request is in flight, and every
 * request carries one submissionId per filled form, so even a retried request
 * is answered "already received" by the server instead of making a second lead.
 * The id is kept until the server accepts, so a retry after a network error is
 * the SAME application.
 */

// Two GST codes share a state name (28/37, 26/DD) — dedupe for the dropdown. Drop the
// GST-only buckets (97 "Other Territory", 99 "Centre Jurisdiction"): not places a business is in.
const NOT_A_PLACE = new Set(['Other Territory', 'Centre Jurisdiction']);
const STATES = [...new Set(Object.values(GST_STATE_BY_CODE))].filter((s) => !NOT_A_PLACE.has(s)).sort();

const label = 'block font-display text-[12px] font-bold uppercase tracking-[0.12em] text-ink-muted mb-1.5';
const inputBase =
  'w-full rounded-lg border bg-obsidian-raised px-3.5 py-3 font-display text-[15px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-gold';

type Status = 'idle' | 'sending' | 'done';

export default function PartnershipForm() {
  const [form, setForm] = useState<PartnerFormState>(EMPTY_PARTNER_FORM);
  const [errors, setErrors] = useState<PartnerFormErrors>({});
  const [status, setStatus] = useState<Status>('idle');
  const [formError, setFormError] = useState('');
  const ready = useIsMounted(); // see the note in useIsMounted: no press before the page's code is running
  const submissionId = useRef<string | null>(null);
  const inFlight = useRef(false);

  const set = (key: keyof PartnerFormState) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((er) => ({ ...er, [key]: undefined }));
  };

  const cls = (key: keyof PartnerFormState) =>
    `${inputBase} ${errors[key] ? 'border-red-500' : 'border-hairline'}`;

  const fieldProps = (key: keyof PartnerFormState) => ({
    id: `pf-${key}`,
    name: key,
    value: form[key],
    onChange: set(key),
    className: cls(key),
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `pf-${key}-error` : undefined,
  });

  const err = (key: keyof PartnerFormState) =>
    errors[key] ? (
      <p id={`pf-${key}-error`} className="mt-1 font-display text-xs text-red-600">{errors[key]}</p>
    ) : null;

  function focusFirstError(found: PartnerFormErrors) {
    const first = (Object.keys(EMPTY_PARTNER_FORM) as (keyof PartnerFormState)[]).find((k) => found[k]);
    if (first) document.getElementById(`pf-${first}`)?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return; // a second click before React re-renders the disabled button
    setFormError('');
    const found = validatePartnerForm(form);
    setErrors(found);
    if (Object.keys(found).length) {
      focusFirstError(found);
      return;
    }

    inFlight.current = true;
    setStatus('sending');
    submissionId.current ??= newSubmissionId();
    try {
      const data = await apiClient.post<{ success: boolean; message?: string }>('/partnership', {
        businessName: form.businessName.trim(),
        businessType: form.businessType,
        contactName: form.contactName.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        city: form.city.trim(),
        state: form.state,
        gstin: form.gstin.trim(),
        yearsInBusiness: form.yearsInBusiness.trim(),
        interests: form.interests.trim(),
        message: form.message.trim(),
        website: form.website,
        submissionId: submissionId.current,
      });
      if (!data?.success) throw new Error(data?.message || 'Submission failed');
      capture('partnership_application_submitted', { businessType: form.businessType });
      pushToGtm({ event: 'generate_lead', form_name: 'partnership' });
      setStatus('done');
      submissionId.current = null;
      document.getElementById('apply')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (caught: unknown) {
      const raw = (caught as { rawData?: { message?: string; errors?: PartnerFormErrors }; status?: number }) ?? {};
      if (raw.rawData?.errors && Object.keys(raw.rawData.errors).length) {
        setErrors(raw.rawData.errors);
        focusFirstError(raw.rawData.errors);
      }
      const msg =
        raw.status === 429
          ? `Too many attempts from this connection. Please wait a while, or call us on ${SUPPORT_PHONE_DISPLAY}.`
          : raw.rawData?.message || (caught instanceof Error ? caught.message : '');
      setFormError(msg || `Something went wrong. Please try again, or call us on ${SUPPORT_PHONE_DISPLAY}.`);
      setStatus('idle');
    } finally {
      inFlight.current = false;
    }
  }

  if (status === 'done') {
    return (
      <div role="status" className="rounded-2xl border border-gold/40 bg-gold/10 p-8 text-center">
        <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-gold" aria-hidden />
        <h3 className="font-display text-2xl font-bold text-ink">Application received</h3>
        <p className="mx-auto mt-3 max-w-md font-display text-ink/70">
          Thank you, {form.contactName.trim().split(' ')[0]}. Our team will call you on {form.phone.trim()} to talk
          through the partnership. Need us sooner? Call{' '}
          <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-semibold text-gold underline underline-offset-4">
            {SUPPORT_PHONE_DISPLAY}
          </a>
          .
        </p>
      </div>
    );
  }

  const sending = status === 'sending';

  return (
    <form method="post" onSubmit={submit} noValidate aria-busy={sending} className="space-y-5">
      {/* Honeypot: off-screen, unreachable by keyboard and hidden from screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="pf-website">Website</label>
        <input id="pf-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="pf-businessName" className={label}>Business name *</label>
          <input {...fieldProps('businessName')} autoComplete="organization" maxLength={PARTNER_LIMITS.businessName} placeholder="e.g. Speed Garage" />
          {err('businessName')}
        </div>

        <div>
          <label htmlFor="pf-businessType" className={label}>Business type *</label>
          <select {...fieldProps('businessType')}>
            <option value="">Choose one</option>
            {PARTNER_BUSINESS_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {err('businessType')}
        </div>

        <div>
          <label htmlFor="pf-yearsInBusiness" className={label}>Years in business *</label>
          <input {...fieldProps('yearsInBusiness')} inputMode="numeric" maxLength={3} placeholder="e.g. 5" />
          {err('yearsInBusiness')}
        </div>

        <div>
          <label htmlFor="pf-contactName" className={label}>Contact person *</label>
          <input {...fieldProps('contactName')} autoComplete="name" maxLength={PARTNER_LIMITS.contactName} />
          {err('contactName')}
        </div>

        <div>
          <label htmlFor="pf-phone" className={label}>Mobile number *</label>
          <input {...fieldProps('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" />
          {err('phone')}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="pf-email" className={label}>Email *</label>
          <input {...fieldProps('email')} type="email" inputMode="email" autoComplete="email" />
          {err('email')}
        </div>

        <div>
          <label htmlFor="pf-city" className={label}>City *</label>
          <input {...fieldProps('city')} autoComplete="address-level2" maxLength={PARTNER_LIMITS.city} />
          {err('city')}
        </div>

        <div>
          <label htmlFor="pf-state" className={label}>State *</label>
          <select {...fieldProps('state')} autoComplete="address-level1">
            <option value="">Choose your state</option>
            {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          {err('state')}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="pf-gstin" className={label}>GSTIN <span className="normal-case tracking-normal font-normal">(optional)</span></label>
          <input {...fieldProps('gstin')} maxLength={20} autoCapitalize="characters" placeholder="15 characters, if you have one" />
          {err('gstin')}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="pf-interests" className={label}>Brands or categories you are interested in *</label>
          <input {...fieldProps('interests')} maxLength={PARTNER_LIMITS.interests} placeholder="e.g. suspension, lighting, Hilux accessories" />
          {err('interests')}
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="pf-message" className={label}>Message <span className="normal-case tracking-normal font-normal">(optional)</span></label>
          <textarea {...fieldProps('message')} rows={4} maxLength={PARTNER_LIMITS.message} placeholder="Tell us about your business — what you fit or sell, your customers, anything you need from us." />
          {err('message')}
        </div>
      </div>

      {formError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 font-display text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{formError}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={!ready || sending}
        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gold px-6 py-3.5 font-display text-[15px] font-bold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
      >
        {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
        {sending ? 'Sending…' : 'Send application'}
      </button>
      <p className="font-display text-xs text-ink-muted">
        We use these details only to contact you about a partnership. No spam, no sharing.
      </p>
    </form>
  );
}
