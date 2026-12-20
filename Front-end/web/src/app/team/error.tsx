'use client';

import PanelRouteError from '@/components/staff/PanelRouteError';

export default function TeamError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PanelRouteError {...props} panel="team" homeHref="/team" />;
}
