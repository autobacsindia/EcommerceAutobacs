'use client';

import PanelRouteError from '@/components/staff/PanelRouteError';

export default function HrError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PanelRouteError {...props} panel="hr" homeHref="/hr" />;
}
