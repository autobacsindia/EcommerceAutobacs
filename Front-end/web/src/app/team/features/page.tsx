'use client';

import FeatureSwitchesPage from '@/components/features/FeatureSwitchesPage';

/**
 * The Developer head's "Feature switches" page. Anyone else reaching this address
 * gets a 403 from the API (routes/features.js) — admins can view, not change.
 */
export default function TeamFeatureSwitchesPage() {
  return <FeatureSwitchesPage />;
}
