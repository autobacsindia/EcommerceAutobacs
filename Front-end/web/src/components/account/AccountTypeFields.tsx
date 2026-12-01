'use client';

import { AlertCircle, CheckCircle } from 'lucide-react';
import { checkGstin } from '@/lib/legal/buyerTypes';
import type { AccountChoice, BusinessForm } from '@/lib/accountType';

interface Props {
  choice: AccountChoice | null;
  onChoice: (c: AccountChoice) => void;
  business: BusinessForm;
  onBusiness: (b: BusinessForm) => void;
  errors?: Partial<Record<keyof BusinessForm | 'choice', string>>;
  /** Hide the "Personal" option (a business account cannot move itself back). */
  businessOnly?: boolean;
  idPrefix?: string;
}

const OPTIONS: { value: AccountChoice; label: string; hint: string }[] = [
  { value: 'personal', label: 'Personal', hint: 'For my own car. Website offers and coupons apply.' },
  { value: 'business', label: 'Business', hint: 'For a GST-registered business. Regular prices, GST invoice.' },
];

/**
 * "Are you buying for a business or for yourself?" + the small set of company
 * details a business account carries (owner 2026-11-30). Used by sign-up, the
 * one-time question after a Google/Facebook sign-up, and the profile page.
 * The GSTIN check here is a convenience; the server re-checks everything.
 */
export default function AccountTypeFields({
  choice, onChoice, business, onBusiness, errors = {}, businessOnly = false, idPrefix = 'acct',
}: Props) {
  const gst = business.gstin.trim() ? checkGstin(business.gstin) : null;
  const input =
    'w-full px-3 py-2 bg-obsidian-raised text-ink border rounded-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold transition-colors font-display placeholder:text-ink-muted';
  const err = (msg?: string) => msg && (
    <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
      <AlertCircle className="w-3 h-3" /> {msg}
    </p>
  );

  return (
    <fieldset className="space-y-3">
      <legend className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-2">
        Who are you buying for?
      </legend>
      <div className="grid grid-cols-2 gap-2" role="radiogroup">
        {OPTIONS.filter((o) => !businessOnly || o.value === 'business').map((o) => (
          <label
            key={o.value}
            className={`border rounded-sm p-3 cursor-pointer transition-colors ${
              choice === o.value ? 'border-gold bg-gold/5' : 'border-hairline bg-obsidian-raised hover:border-gold/40'
            }`}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name={`${idPrefix}-type`}
                value={o.value}
                checked={choice === o.value}
                onChange={() => onChoice(o.value)}
                className="h-4 w-4 accent-gold"
              />
              <span className="font-display text-sm font-bold text-ink">{o.label}</span>
            </span>
            <span className="block text-xs text-ink-muted font-display mt-1">{o.hint}</span>
          </label>
        ))}
      </div>
      {err(errors.choice)}

      {choice === 'business' && (
        <div className="space-y-3">
          <div>
            <label htmlFor={`${idPrefix}-legal`} className="block text-xs font-display font-bold text-ink/70 mb-1">
              Company name (as on GST)
            </label>
            <input
              id={`${idPrefix}-legal`}
              value={business.legalName}
              maxLength={200}
              onChange={(e) => onBusiness({ ...business, legalName: e.target.value })}
              className={`${input} ${errors.legalName ? 'border-red-500' : 'border-hairline'}`}
            />
            {err(errors.legalName)}
          </div>
          <div>
            <label htmlFor={`${idPrefix}-gstin`} className="block text-xs font-display font-bold text-ink/70 mb-1">
              GSTIN
            </label>
            <input
              id={`${idPrefix}-gstin`}
              value={business.gstin}
              maxLength={20}
              placeholder="e.g. 27AAPFU0939F1ZV"
              autoCapitalize="characters"
              onChange={(e) => onBusiness({ ...business, gstin: e.target.value.toUpperCase() })}
              className={`${input} uppercase ${errors.gstin ? 'border-red-500' : 'border-hairline'}`}
            />
            {errors.gstin ? err(errors.gstin) : gst && (gst.valid ? (
              <p className="mt-1 text-xs text-green-700 font-display flex items-center gap-1">
                <CheckCircle className="w-3 h-3" /> Valid GSTIN · {gst.state}
              </p>
            ) : err(gst.message))}
          </div>
          <div>
            <label htmlFor={`${idPrefix}-trade`} className="block text-xs font-display font-bold text-ink/70 mb-1">
              Trade name <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <input
              id={`${idPrefix}-trade`}
              value={business.tradeName}
              maxLength={200}
              onChange={(e) => onBusiness({ ...business, tradeName: e.target.value })}
              className={`${input} border-hairline`}
            />
          </div>
        </div>
      )}
    </fieldset>
  );
}
