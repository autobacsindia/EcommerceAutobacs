'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import apiClient from '@/lib/api-client';
import AccountTypeFields from '@/components/account/AccountTypeFields';
import {
  EMPTY_BUSINESS_FORM, businessFormErrors, toAccountTypePayload,
  type AccountChoice, type BusinessForm,
} from '@/lib/accountType';

/**
 * Pages where a pop-up would get in the way (sign-in itself, staff panels). Also the
 * profile, where a new account now lands, and checkout, which asks "Who is this
 * purchase for?" itself (owner, 2026-12-17: the choice belongs at the order step).
 */
const SKIP_PREFIXES = ['/login', '/register', '/auth', '/admin', '/team', '/hr', '/thank-you-2026', '/profile', '/checkout'];

/**
 * Asked ONCE after a Google / Facebook sign-up (those skip the sign-up form):
 * "business or personal?". Shown only when the server flags the account
 * (`accountTypePending`) — existing customers are never asked.
 */
export default function AccountTypePrompt() {
  const { user, refreshUser } = useAuth();
  const pathname = usePathname() || '';
  const [choice, setChoice] = useState<AccountChoice | null>(null);
  const [business, setBusiness] = useState<BusinessForm>(EMPTY_BUSINESS_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  if (!user || user.role !== 'customer' || !user.accountTypePending) return null;
  if (SKIP_PREFIXES.some((p) => pathname.startsWith(p))) return null;

  const save = async () => {
    const e: Record<string, string> = {};
    if (!choice) e.choice = 'Choose Personal or Business';
    if (choice === 'business') Object.assign(e, businessFormErrors(business));
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    setServerError(null);
    try {
      await apiClient.put('/profile/account-type', toAccountTypePayload(choice!, business));
      await refreshUser();
    } catch (err: any) {
      setServerError(err?.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="acct-prompt-title">
      <div className="w-full max-w-md bg-obsidian border border-hairline rounded-lg p-6 space-y-4">
        <h2 id="acct-prompt-title" className="text-xl font-display font-bold text-ink">One quick question</h2>
        <p className="text-sm text-ink-muted font-display">
          Is this account for you, or for a GST-registered business? Business accounts pay regular
          website prices and get a GST invoice; offers and coupons are for personal customers.
        </p>
        <AccountTypeFields
          idPrefix="prompt"
          choice={choice}
          onChoice={setChoice}
          business={business}
          onBusiness={setBusiness}
          errors={errors}
        />
        {serverError && <p className="text-sm text-red-600 font-display">{serverError}</p>}
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-2.5 px-4 rounded-full disabled:opacity-50 flex items-center justify-center"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
        </button>
      </div>
    </div>
  );
}
