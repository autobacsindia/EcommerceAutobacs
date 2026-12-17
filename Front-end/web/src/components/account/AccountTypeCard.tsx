'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import apiClient from '@/lib/api-client';
import AccountTypeFields from '@/components/account/AccountTypeFields';
import {
  businessFormErrors, isBusiness, toAccountTypePayload,
  type BusinessForm,
} from '@/lib/accountType';

/**
 * "My profile": business (B2B) or personal (B2C). A personal customer may make the
 * account a business one; a business customer may update their GST details. Going
 * back to personal is only through our accounts team (owner 2026-11-30) — the
 * server refuses it, this card simply does not offer it.
 */
export default function AccountTypeCard() {
  const { user, refreshUser } = useAuth();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<BusinessForm>({ legalName: '', tradeName: '', gstin: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  if (!user || user.role !== 'customer') return null;
  const business = isBusiness(user.accountType);
  /*
    Personal customers are not asked "business or personal?" on their profile (owner,
    2026-12-17): it is only needed at the order step, where "Who is this purchase
    for?" already takes a GSTIN for that order. A business account (set at sign-up or
    by our accounts team) still sees its GST details here and can correct them.
  */
  if (!business) return null;

  const start = () => {
    setForm({
      legalName: user.business?.legalName || '',
      tradeName: user.business?.tradeName || '',
      gstin: user.business?.gstin || '',
    });
    setErrors({});
    setServerError(null);
    setEditing(true);
  };

  const save = async () => {
    const e = businessFormErrors(form);
    setErrors(e as Record<string, string>);
    if (Object.keys(e).length) return;
    setSaving(true);
    setServerError(null);
    try {
      await apiClient.put('/profile/account-type', toAccountTypePayload('business', form));
      await refreshUser();
      setEditing(false);
    } catch (err: any) {
      setServerError(err?.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-obsidian border border-hairline rounded-lg p-6 mb-6">
      <h3 className="text-sm font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-3">Account type</h3>
      <p className="font-display text-ink">Business account</p>
      {business && user.business && (
        <p className="text-sm text-ink-muted font-display mt-1">
          {user.business.legalName}{user.business.tradeName ? ` (${user.business.tradeName})` : ''} · GSTIN{' '}
          <span className="font-mono">{user.business.gstin}</span>
        </p>
      )}
      <p className="text-xs text-ink-muted font-display mt-2">
        {business
          ? 'Business accounts pay the regular website price and get a GST invoice. To change to a personal account, please contact us.'
          : 'Buying for a GST-registered business? Make this a business account. Business accounts pay regular prices; offers and coupons are for personal customers.'}
      </p>

      {!editing ? (
        <button type="button" onClick={start} className="mt-3 text-gold text-sm font-display font-bold hover:underline">
          {business ? 'Edit GST details' : 'Make this a business account'}
        </button>
      ) : (
        <div className="mt-4 space-y-3 max-w-md">
          <AccountTypeFields
            idPrefix="profile"
            choice="business"
            onChoice={() => {}}
            businessOnly
            business={form}
            onBusiness={setForm}
            errors={errors}
          />
          {serverError && <p className="text-sm text-red-600 font-display">{serverError}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="bg-gold hover:opacity-90 text-white font-display font-bold py-2 px-4 rounded-full disabled:opacity-50 flex items-center"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="border border-hairline text-ink font-display py-2 px-4 rounded-full">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
