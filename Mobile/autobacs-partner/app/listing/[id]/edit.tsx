import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../../../src/api';
import type { Listing } from '../../../src/api';
import { editGate } from '../../../src/features/editGate';
import { ListingEditor } from '../../../src/features/ListingEditor';
import { listingKey } from '../../../src/features/listingCache';
import { ErrorState, Loading } from '../../../src/ui';

export default function EditListing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Always start an edit from the server's latest copy (fresh rev), never a stale cache.
  const q = useQuery({ queryKey: listingKey(id), queryFn: () => api.getListing(id), staleTime: 0, refetchOnMount: 'always' });
  // The copy the editor started from. Later cache writes (the save's own reply,
  // a refetch) must not re-mount the editor mid-save (src/features/editGate.ts).
  const [first, setFirst] = useState<Listing | null>(null);
  const gate = editGate({ hasData: !!q.data, isError: q.isError, isFetchedAfterMount: q.isFetchedAfterMount }, !!first);
  if (gate === 'editor' && !first && q.data) setFirst(q.data); // latch once (React re-renders at once)
  if (gate === 'loading') return <Loading />;
  if (gate === 'error') return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (!first) return <Loading />;
  return <ListingEditor key={id} initial={first} />;
}
