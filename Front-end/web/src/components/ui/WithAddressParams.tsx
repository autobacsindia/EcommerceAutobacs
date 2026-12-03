'use client';

import { Suspense, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';

function Inner({ render }: { render: (params: URLSearchParams) => ReactNode }) {
  const params = useSearchParams();
  return <>{render(new URLSearchParams(params?.toString() ?? ''))}</>;
}

/**
 * Hands a page's address parameters (`?focus=`, `?tab=`) to a list, inside the
 * Suspense boundary Next needs around useSearchParams — so the list components
 * take plain props and stay easy to test and reuse.
 */
export default function WithAddressParams({ render }: { render: (params: URLSearchParams) => ReactNode }) {
  return <Suspense fallback={null}><Inner render={render} /></Suspense>;
}
