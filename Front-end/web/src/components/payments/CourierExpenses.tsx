'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { paymentKeys } from './api';
import CourierExpenseForm, { courierSavedText } from './CourierExpenseForm';
import CourierPaymentsList from './CourierPaymentsList';
import { courierKeys } from './couriers';

/**
 * Payments → Courier expenses: record what was paid (or is owed) to a courier partner, and
 * see every past one. The same records as the Courier partners page and an order's
 * expenses. `canAdd`: operations and procurement (the server decides); accounts looks and approves.
 */
export default function CourierExpenses({ canAdd }: { canAdd: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  return (
    <div className="space-y-4">
      {canAdd && !adding && (
        <button type="button" onClick={() => { setAdding(true); setNotice(''); }}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          <Plus className="h-4 w-4" /> Add courier expense
        </button>
      )}
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {adding && (
        <CourierExpenseForm onCancel={() => setAdding(false)} onDone={(r) => {
          setAdding(false);
          setNotice(courierSavedText(r));
          qc.invalidateQueries({ queryKey: paymentKeys.all });
          qc.invalidateQueries({ queryKey: courierKeys.all });
        }} />
      )}
      <CourierPaymentsList />
    </div>
  );
}
