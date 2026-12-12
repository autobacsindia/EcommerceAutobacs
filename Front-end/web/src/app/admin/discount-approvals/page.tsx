'use client';

import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import DiscountApprovalsList from '@/components/approvals/DiscountApprovalsList';

/**
 * Admin: GTM discounts above 10% waiting for approval ("prior approval mandatory").
 * The GTM head approves the same requests from the team panel; whoever decides
 * first wins and the other sees it decided. Also a section of the Approvals tab.
 */
export default function AdminDiscountApprovalsPage() {
  const queryClient = useQueryClient();
  return (
    <div className="max-w-4xl space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Discount approvals</h1>
          <p className="text-sm text-gray-500">GTM quotations with more than 10% off the website price. They cannot be shared or accepted until approved.</p>
        </div>
        <button type="button" onClick={() => queryClient.invalidateQueries({ queryKey: staffKeys.quotations() })}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>
      <DiscountApprovalsList adminDecides />
    </div>
  );
}
