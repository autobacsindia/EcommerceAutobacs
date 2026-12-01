'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { problemKeys } from '@/hooks/queries/keys';
import { sendForm } from '@/components/tasks/media';
import type { Problem, ProblemFilters, ProblemMeta, ProblemOutcome, ProblemPage } from './types';

const BASE = '/staff/problems';
type One = { problem: Problem };

export function useProblemMeta() {
  return useQuery({ queryKey: problemKeys.meta(), queryFn: () => apiClient.get<ProblemMeta>(`${BASE}/meta`), staleTime: 5 * 60_000 });
}

export function useProblemPages(filters: ProblemFilters) {
  return useInfiniteQuery({
    queryKey: problemKeys.list(filters),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ tab: filters.tab, sort: filters.sort });
      for (const k of ['status', 'team', 'from', 'to', 'q'] as const) if (filters[k]) qs.set(k, filters[k]);
      if (pageParam) qs.set('cursor', pageParam);
      return apiClient.get<ProblemPage>(`${BASE}?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
}

export function useProblem(id: string) {
  return useQuery({ queryKey: problemKeys.one(id), queryFn: () => apiClient.get<One>(`${BASE}/${encodeURIComponent(id)}`).then((r) => r.problem) });
}

/** After any change: show the server's answer, and reload the lists. Never optimistic. */
function useApply() {
  const queryClient = useQueryClient();
  return (problem: Problem) => {
    queryClient.setQueryData(problemKeys.one(problem.id), problem);
    void queryClient.invalidateQueries({ queryKey: problemKeys.lists() });
  };
}

export type ProblemDraft = { title: string; description: string; files: File[]; clientId: string };

export function useCreateProblem() {
  const apply = useApply();
  return useMutation({
    mutationFn: ({ title, description, files, clientId }: ProblemDraft) => {
      if (!files.length) return apiClient.post<One>(BASE, { title, description, clientId }).then((r) => r.problem);
      const form = new FormData();
      form.append('title', title);
      form.append('description', description);
      form.append('clientId', clientId);
      for (const f of files) form.append('files', f);
      return sendForm<One>(BASE, form).then((r) => r.problem);
    },
    onSuccess: apply,
  });
}

const path = (id: string, rest = '') => `${BASE}/${encodeURIComponent(id)}${rest}`;

export function useUpdateProblem(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (changes: { title?: string; description?: string }) => apiClient.patch<One>(path(id), changes).then((r) => r.problem),
    onSuccess: apply,
  });
}

export function useAddAttempt(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (attempt: { text: string; outcome: ProblemOutcome }) => apiClient.post<One>(path(id, '/attempts'), attempt).then((r) => r.problem),
    onSuccess: apply,
  });
}

export function useResolveProblem(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (resolution: string) => apiClient.post<One>(path(id, '/resolve'), { resolution }).then((r) => r.problem),
    onSuccess: apply,
  });
}

export function useReopenProblem(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: () => apiClient.post<One>(path(id, '/reopen'), {}).then((r) => r.problem),
    onSuccess: apply,
  });
}

export function useAddProblemFiles(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (files: File[]) => {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      return sendForm<One>(path(id, '/files'), form).then((r) => r.problem);
    },
    onSuccess: apply,
  });
}

export function useRemoveProblemFile(id: string) {
  const apply = useApply();
  return useMutation({
    mutationFn: (url: string) => apiClient.delete<One>(url.replace(/^\/api\/v1/, '')).then((r) => r.problem),
    onSuccess: apply,
  });
}
