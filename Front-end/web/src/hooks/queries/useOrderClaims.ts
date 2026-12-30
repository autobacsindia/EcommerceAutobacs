'use client';

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { approvalKeys, incentiveKeys, orderClaimKeys } from './keys';
import type { ClaimFilter, ClaimForm, ClaimMatch, ClaimOrderOption, ClaimPage, OrderClaim } from '@/lib/orderClaims';

export function useOrderClaimPolicy() {
  return useQuery({
    queryKey: orderClaimKeys.policy(),
    queryFn: () => apiClient.get<{ canSubmit: boolean; canDecide: boolean }>('/order-claims/policy'),
    staleTime: 5 * 60 * 1000,
  });
}

/** `mine` = the salesperson's own claims; `queue` = everyone's (marketing head, admin). */
export function useOrderClaims(mode: 'mine' | 'queue', status: ClaimFilter) {
  return useInfiniteQuery({
    queryKey: orderClaimKeys.list(mode, status),
    queryFn: ({ pageParam }) => apiClient.get<ClaimPage>(
      `/order-claims${mode === 'mine' ? '/mine' : ''}?status=${status}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });
}

/** Refetch the lists, the points and the approval counts a change can move. Never guessed locally. */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: orderClaimKeys.lists() });
    qc.invalidateQueries({ queryKey: approvalKeys.summary() });
    qc.invalidateQueries({ queryKey: incentiveKeys.all });
  };
}

/** The real orders the typed order ID or phone names. */
export function useMatchOrder() {
  return useMutation({
    mutationFn: (body: { orderRef: string; phone: string }) => apiClient.post<ClaimMatch>('/order-claims/match', body),
  });
}

export function useSubmitOrderClaim() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: ClaimForm & { claimId: string; orderId?: string }) =>
      apiClient.post<{ claim: OrderClaim }>('/order-claims', body).then((r) => r.claim),
    onSuccess: refresh,
  });
}

/** Orders a claim can be linked to, each with the points it would give. */
export function useClaimOrders(id: string, search: string) {
  return useQuery({
    queryKey: orderClaimKeys.orders(id, search),
    queryFn: () => apiClient.post<{ orders: ClaimOrderOption[] }>(`/order-claims/${id}/orders`, { search }).then((r) => r.orders),
    staleTime: 0,
  });
}

export function useDecideOrderClaim() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...d }: { id: string } & ({ orderId: string } | { reason: string })) =>
      apiClient.post<{ claim: OrderClaim }>(`/order-claims/${id}/${'orderId' in d ? 'approve' : 'reject'}`, d).then((r) => r.claim),
    // An error may mean someone else decided it first: show the latest either way.
    onSettled: refresh,
  });
}
