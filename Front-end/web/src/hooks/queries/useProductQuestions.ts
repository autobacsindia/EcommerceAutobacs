'use client';

import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { productQuestionKeys } from './keys';

export type QuestionStatus = 'pending' | 'answered' | 'rejected';

export interface AdminQuestion {
  _id: string;
  product?: { _id: string; name: string; slug?: string } | null;
  userName: string;
  email?: string;
  question: string;
  answer?: string;
  status: QuestionStatus;
  createdAt: string;
}

export interface AdminQuestionPage {
  success: boolean;
  data: AdminQuestion[];
  nextCursor: string | null;
}

/** The staff queue for one status, newest first, 20 per page (keyset cursor). */
export function useAdminQuestions(status: QuestionStatus) {
  return useInfiniteQuery({
    queryKey: productQuestionKeys.admin(status),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ status, limit: '20' });
      if (pageParam) params.set('cursor', pageParam);
      return apiClient.get<AdminQuestionPage>(`/product-questions/admin?${params.toString()}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });
}

/** Answering or rejecting moves a question between tabs, so every tab refetches. */
function useRefreshQuestions() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productQuestionKeys.all });
}

export function useAnswerQuestion() {
  const refresh = useRefreshQuestions();
  return useMutation({
    mutationFn: ({ id, answer }: { id: string; answer: string }) =>
      apiClient.put(`/product-questions/${id}/answer`, { answer, isPublic: true }),
    onSuccess: refresh,
  });
}

export function useRejectQuestion() {
  const refresh = useRefreshQuestions();
  return useMutation({
    mutationFn: (id: string) => apiClient.put(`/product-questions/${id}/reject`, {}),
    onSuccess: refresh,
  });
}
