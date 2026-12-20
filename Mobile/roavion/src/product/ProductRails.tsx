/**
 * The product page's related-product rails, as on the website's product page:
 * "Similar products" (server-picked), "Frequently bought together" (admin-curated)
 * and "Recently viewed" (ids kept on this phone, products read live).
 *
 * Each rail is decorative: it hides itself when empty or when its read fails.
 */
import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchProductsByIds, type Product } from '../api/catalogue';
import { fetchComplementary, fetchSimilar } from '../api/productExtras';
import ProductRail from '../home/ProductRail';
import { useZeroDelivery } from './useProductExtras';
import { forgetViews, useRecentlyViewed } from './useRecentlyViewed';

function Rail({ overline, title, subtitle, products, loading }: {
  overline?: string;
  title: string;
  subtitle?: string;
  products: Product[];
  loading: boolean;
}) {
  const zero = useZeroDelivery(useMemo(() => products.map((p) => p.id), [products]));
  return <ProductRail overline={overline} title={title} subtitle={subtitle} products={products} loading={loading} zeroDelivery={zero} />;
}

export function SimilarRail({ productId }: { productId: string }) {
  const q = useQuery({
    queryKey: ['product', productId, 'similar'],
    queryFn: ({ signal }) => fetchSimilar(productId, signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  return <Rail overline="You may also like" title="Similar products" products={q.data ?? []} loading={q.isLoading} />;
}

export function ComplementaryRail({ productId }: { productId: string }) {
  const q = useQuery({
    queryKey: ['product', productId, 'complementary'],
    queryFn: ({ signal }) => fetchComplementary(productId, signal),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  return (
    <Rail
      overline="Recommended"
      title="Frequently bought together"
      subtitle="Complete your purchase with these"
      products={q.data ?? []}
      loading={q.isLoading}
    />
  );
}

/**
 * Products this phone opened recently, newest first. `excludeId` leaves out the
 * product on screen. Ids the server no longer has are forgotten.
 */
export function RecentlyViewedRail({ excludeId }: { excludeId?: string }) {
  const { ids, ready } = useRecentlyViewed();
  const wanted = useMemo(() => ids.filter((id) => id !== excludeId), [ids, excludeId]);
  const q = useQuery({
    queryKey: ['recently-viewed', wanted.join(',')],
    queryFn: ({ signal }) => fetchProductsByIds(wanted, signal),
    enabled: ready && wanted.length > 0,
    staleTime: 60_000,
    retry: 1,
  });
  const gone = q.data?.gone;
  useEffect(() => {
    if (gone?.length) void forgetViews(gone);
  }, [gone]);

  if (!ready || wanted.length === 0) return null;
  return <Rail overline="Pick up where you left off" title="Recently viewed" products={q.data?.products ?? []} loading={q.isLoading} />;
}
