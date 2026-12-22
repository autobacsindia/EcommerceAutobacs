/** Updates feed: cache key + where tapping an update goes. */
import { router } from 'expo-router';
import type { PushTarget } from '../push/routes';

export const updatesKey = ['updates'] as const;

/** Also where a notification tap goes (push/routes.ts validates it first). */
export function openTarget(t: PushTarget) {
  switch (t.type) {
    case 'listing':
      router.push({ pathname: '/listing/[id]', params: { id: t.id } });
      return;
    case 'enquiry':
      router.push({ pathname: '/enquiry/[id]', params: { id: t.id } });
      return;
    case 'quote':
      router.push({ pathname: '/quote/[id]', params: { id: t.id } });
      return;
    case 'payments':
      router.navigate('/payments');
      return;
    case 'products':
      router.navigate('/products');
      return;
    case 'updates':
      router.navigate('/updates');
      return;
    default:
      router.navigate('/profile');
  }
}
