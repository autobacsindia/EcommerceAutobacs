/**
 * "Tell me when it's back" on an out-of-stock product (or the chosen option).
 *
 * Uses the website's existing back-in-stock list (POST /products/:id/notify-me,
 * GET /stock-notifications/mine): one request per customer per item, cleared
 * by the server the moment an admin sets it back to "in" or "low" — after which
 * the customer gets one email and, if this phone allowed it, one notification.
 *
 * The button shows "We'll tell you" only once the SERVER has the request (on
 * load, from the server's list; after a tap, from the server's answer).
 * Tapping is also the moment we ask for notification permission.
 */
import { useState } from 'react';
import { useRouter, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api/client';
import { enablePush } from '../notifications/push';
import { useApp } from '../store';
import { PremiumButton, useToast } from '../ui';

type MineResponse = { requests?: { variantId?: string | null }[] };

export function BackInStockButton({ productId, variantId = null, slug }: { productId: string; variantId?: string | null; slug: string }) {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { customer } = useApp();
  const [busy, setBusy] = useState(false);
  const key = ['restock-alert', customer?.id ?? null, productId, variantId ?? null];

  const waiting = useQuery({
    queryKey: key,
    enabled: !!customer,
    queryFn: async ({ signal }) => {
      const res = await api.get<MineResponse>(`/stock-notifications/mine?productId=${encodeURIComponent(productId)}`, signal);
      return (res.requests || []).some((r) => (r.variantId ?? null) === (variantId ?? null));
    },
  });
  const on = !!customer && waiting.data === true;

  const onPress = async () => {
    if (!customer) {
      router.push(`/login?next=${encodeURIComponent(`/product/${slug}`)}` as Href);
      return;
    }
    if (on || busy) return;
    setBusy(true);
    try {
      await api.post(`/products/${productId}/notify-me`, variantId ? { variantId } : {});
      queryClient.setQueryData(key, true);
      const push = await enablePush();
      toast.show({
        message: push ? "We'll send you a notification when it's back" : "We'll email you when it's back",
        icon: 'notifications-outline',
      });
    } catch (err) {
      // 409 = it came back in stock meanwhile: reload the product instead.
      if (err instanceof ApiError && err.status === 409) {
        toast.show({ message: 'Good news — it may be back already. Pull to refresh.', icon: 'refresh-outline' });
        queryClient.invalidateQueries({ queryKey: ['product'] });
      } else {
        toast.show({ message: (err as Error).message || 'Could not save that. Please try again.', icon: 'alert-circle-outline' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <PremiumButton
      label={on ? "We'll tell you" : "Tell me when it's back"}
      icon={on ? 'checkmark' : 'notifications-outline'}
      variant={on ? 'outline' : 'green'}
      size="sm"
      onPress={onPress}
      loading={busy || (!!customer && waiting.isLoading)}
      disabled={on}
      haptic={false}
      accessibilityLabel={on ? "We'll tell you when it's back in stock" : "Tell me when it's back in stock"}
    />
  );
}
