/**
 * Sending a Google review screenshot (RV web: SubmitReviewForm). Pure, tested.
 * These checks only give a quick answer before the upload; the server
 * (services/googleReviewService.js) checks the image, duplicates and the order again.
 */
import { kindOf, mb, type PickedFile } from './attachments';

export type ReviewForm = {
  customerName: string;
  customerPhone: string;
  orderRef: string;
  /** Stars seen on Google; null = not said. */
  claimedStars: number | null;
  notes: string;
};

export const emptyReview = (over: Partial<ReviewForm> = {}): ReviewForm => ({ customerName: '', customerPhone: '', orderRef: '', claimedStars: null, notes: '', ...over });

/** The first thing to fix, or '' when it can be sent. `maxBytes` is the server's own limit (GET /google-reviews/policy). */
export function reviewFormProblem(f: ReviewForm, photo: PickedFile | null, maxBytes?: number): string {
  if (!photo) return 'Add the screenshot of the review.';
  if (kindOf(photo) !== 'photo') return 'The screenshot must be a JPG, PNG or WebP image.';
  if (maxBytes && photo.size && photo.size > maxBytes) return `The screenshot is too large (${mb(maxBytes)} maximum).`;
  const digits = f.customerPhone.replace(/\D/g, '');
  if (!f.customerName.trim() && !digits) return 'Enter the customer’s name or phone number.';
  if (digits && digits.length < 10) return 'Enter the customer’s 10-digit mobile number, or leave it empty.';
  return '';
}

/** The text fields of POST /google-reviews. `submitId`: one per form, so a retry never makes a second review. */
export function reviewFields(f: ReviewForm, submitId: string): [string, string][] {
  return [
    ['submitId', submitId],
    ['customerName', f.customerName.trim()],
    ['customerPhone', f.customerPhone.trim()],
    ['orderRef', f.orderRef.trim()],
    ...(f.claimedStars ? [['claimedStars', String(f.claimedStars)] as [string, string]] : []),
    ['notes', f.notes.trim()],
  ];
}
