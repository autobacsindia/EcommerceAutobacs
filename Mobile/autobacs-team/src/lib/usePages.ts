/** A list read page by page with the server's cursor ("Show more"). */
import { useInfiniteQuery } from '@tanstack/react-query';
import type { Page } from '../api';
import { joinPages } from './pages';

export function usePages<T extends { id: string }, P extends Page<T> = Page<T>>(
  queryKey: readonly unknown[],
  read: (cursor: string | null) => Promise<P & Page<T>>,
  options: { enabled?: boolean; refetchInterval?: number; staleTime?: number } = {},
) {
  const q = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => read(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
    ...options,
  });
  return { ...q, rows: joinPages<T>(q.data?.pages) };
}
export type Pages<T extends { id: string }> = ReturnType<typeof usePages<T>>;
