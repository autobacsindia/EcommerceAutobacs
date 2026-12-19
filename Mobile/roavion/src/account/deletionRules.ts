/**
 * "Delete my account": the words the customer reads. Plain logic, no native
 * imports, so it runs under `npm test`. The screen is app/(tabs)/account.tsx.
 */

export type DeletionBlocker = { code: string; message: string } | null;

/** What happens, said once before the customer confirms. */
export function deletionConfirmMessage(loyaltyPointsLost: number): string {
  const lines = [
    'Your account, saved addresses, cart, saved items and reels will be removed, and you will be signed out on every device.',
    'Your past orders stay on record only because the law requires invoices to be kept. Your name and contact details are removed from the account.',
  ];
  if (loyaltyPointsLost > 0) {
    const pts = loyaltyPointsLost === 1 ? '1 Roav Point' : `${loyaltyPointsLost} Roav Points`;
    lines.push(`You will lose ${pts}.`);
  }
  lines.push('This cannot be undone.');
  return lines.join('\n\n');
}

/** Why it cannot be done yet, as an alert. `contact` = offer a way to reach support. */
export function blockerAlert(blocker: NonNullable<DeletionBlocker>): { title: string; message: string; contact: boolean } {
  switch (blocker.code) {
    case 'OPEN_ORDERS':
      return { title: 'An order is on its way', message: blocker.message, contact: false };
    case 'STORE_CREDIT':
      return { title: 'You have store credit', message: blocker.message, contact: true };
    case 'STAFF_ACCOUNT':
      return { title: 'Staff account', message: blocker.message, contact: false };
    default:
      return { title: 'Cannot delete yet', message: blocker.message || 'Please contact us to delete your account.', contact: true };
  }
}

/** The server's refusal at the final step (the situation changed after the preview). */
export function deletionErrorMessage(err: { code?: string; status?: number; message?: string } | null | undefined): string {
  if (err?.code && ['OPEN_ORDERS', 'STORE_CREDIT', 'STAFF_ACCOUNT', 'ALREADY_DELETED'].includes(err.code) && err.message) {
    return err.message;
  }
  if (err?.status === 401) return 'Please sign in again, then delete your account.';
  return 'We could not delete your account just now. Please check your connection and try again.';
}
