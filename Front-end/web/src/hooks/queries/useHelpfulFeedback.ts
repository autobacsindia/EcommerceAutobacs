'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { helpfulKeys } from './keys';

export interface HelpfulTotal { item: string; yes: number; no: number }
export interface HelpfulComment { _id: string; item: string; helpful: boolean; comment: string; createdAt: string }

/** Yes / No totals per question, the most "No" answers first. */
export const useHelpfulSummary = () => useQuery({
  queryKey: helpfulKeys.summary(),
  queryFn: () => apiClient.get<{ data: HelpfulTotal[] }>('/helpful/summary').then((r) => r.data),
});

/** Comments, newest first, 20 at a time (keyset cursor). */
export const useHelpfulComments = () => useInfiniteQuery({
  queryKey: helpfulKeys.comments(),
  queryFn: ({ pageParam }) => apiClient.get<{ data: HelpfulComment[]; nextCursor: string | null }>(
    `/helpful/comments${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
  ),
  initialPageParam: '' as string,
  getNextPageParam: (last) => last.nextCursor || undefined,
});
