/** Updates feed: cache key + where tapping an update goes. */
import { router } from 'expo-router';
import type { UpdateTarget } from '../api';

export const updatesKey = ['updates'] as const;

export function openTarget(t: UpdateTarget) {
  switch (t.type) {
    case 'listing':
      router.push({ pathname: '/listing/[id]', params: { id: t.id } });
      return;
    case 'enquiry':
      router.push({ pathname: '/enquiry/[id]', params: { id: t.id } });
      return;
    case 'payments':
      router.navigate('/payments');
      return;
    case 'products':
      router.navigate('/products');
      return;
    default:
      router.navigate('/profile');
  }
}
