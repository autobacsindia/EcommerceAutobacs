/**
 * The signed-in customer's own account extras: email verification, business /
 * personal account type, and the profile photo. Every route is keyed on the
 * signed-in user (no :id), so nobody can reach another person's account here.
 */
import { api } from './client';
import { readAccountType, toAccountTypePayload, type AccountChoice, type BusinessForm } from '../account/accountTypeRules';
import { avatarFileName, avatarMime, type PickedImage } from '../account/avatarRules';
import type { Customer } from './account';

export interface VerificationStatus {
  isVerified: boolean;
  email: string;
  verifiedAt: string | null;
}

export async function fetchVerificationStatus(signal?: AbortSignal): Promise<VerificationStatus> {
  const res = await api.get<{ isVerified?: boolean; email?: string; verifiedAt?: string | null }>('/auth/verification-status', signal);
  return { isVerified: res.isVerified === true, email: res.email ?? '', verifiedAt: res.verifiedAt ?? null };
}

/**
 * Send a new verification link. The account's email is sent too: the server
 * prefers the signed-in account's own address and only falls back to the body.
 * Resolves with the server's sentence; rejects with its reason (e.g. already verified).
 */
export async function resendVerification(email: string): Promise<string> {
  const res = await api.post<{ message?: string }>('/auth/resend-verification', { email });
  return res.message || 'Verification email sent. Please check your inbox.';
}

/** PUT /profile/account-type — personal → business, or update the business's GST details. */
export async function saveAccountType(
  choice: AccountChoice,
  form?: BusinessForm,
): Promise<Pick<Customer, 'accountType' | 'accountTypePending' | 'company' | 'business'>> {
  const res = await api.put<Record<string, unknown>>('/profile/account-type', toAccountTypePayload(choice, form));
  const saved = readAccountType(res);
  // `business` drives "no offer prices" elsewhere in the app; set it from the server's answer only.
  return { ...saved, ...(saved.accountType ? { business: saved.accountType === 'enterprise' } : {}) };
}

/** Upload or replace the profile photo. Returns the new photo's URL. */
export async function uploadAvatar(image: PickedImage): Promise<string> {
  const form = new FormData();
  // React Native's FormData takes a { uri, name, type } file part.
  form.append('avatar', { uri: image.uri, name: avatarFileName(image), type: avatarMime(image) || 'image/jpeg' } as unknown as Blob);
  const res = await api.upload<{ avatar?: { url?: string } }>('/profile/avatar', form, 60_000);
  const url = res.avatar?.url;
  if (!url) throw new Error('The photo did not upload. Please try again.');
  return url;
}

export async function removeAvatar(): Promise<void> {
  await api.del('/profile/avatar');
}
