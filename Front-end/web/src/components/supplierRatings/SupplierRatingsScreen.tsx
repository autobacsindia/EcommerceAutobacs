'use client';

import { useListParams } from '@/lib/hooks/useListParams';
import PastOrders from './PastOrders';
import SupplierHistory from './SupplierHistory';
import SupplierList from './SupplierList';

const TABS = [{ value: 'orders', label: 'Past orders' }, { value: 'suppliers', label: 'Suppliers' }] as const;

/**
 * Supplier ratings, for Procurement (rates past orders) and the admin (reads). Which tab,
 * and which supplier is open, live in the page address. The server decides who may write.
 */
export default function SupplierRatingsScreen({ first }: { first: 'orders' | 'suppliers' }) {
  const { values: v, set } = useListParams({ tab: first as string, supplier: '' });
  const tab = TABS.some((t) => t.value === v.tab) ? v.tab : first;
  const openSupplier = (supplier: string) => set({ supplier });
  if (v.supplier) return <SupplierHistory supplierId={v.supplier} onBack={() => set({ supplier: '' })} />;
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Supplier ratings" className="flex gap-2">
        {TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => set({ tab: t.value })}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === t.value ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>{t.label}</button>
        ))}
      </div>
      {tab === 'orders' ? <PastOrders onSupplier={openSupplier} /> : <SupplierList onSupplier={openSupplier} />}
    </div>
  );
}
