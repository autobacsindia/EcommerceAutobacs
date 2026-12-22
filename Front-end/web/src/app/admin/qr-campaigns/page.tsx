'use client';

import QrCampaigns from '@/components/staff/qr/QrCampaigns';
import { usePanel } from '@/lib/usePanel';

/** QR coupon campaigns: admin, and Marketing through /team/marketing/qr-campaigns. The API checks both. */
export default function QrCampaignsPage() {
  const { base } = usePanel();
  return <QrCampaigns canEdit orderHref={(id) => `${base}/orders/${id}`} />;
}
