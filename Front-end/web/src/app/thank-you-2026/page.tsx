import type { Metadata } from 'next';
import YearEndSurvey from '@/components/survey/YearEndSurvey';

/**
 * Anonymous year-end staff survey. Shared with staff by direct link only: never
 * indexed (robots.ts disallow + noindex here), never in the sitemap, and
 * deliberately outside the config-driven PageSeo system, which manages pages we
 * want found (same as /staff-invite).
 */
export const metadata: Metadata = {
  title: 'Year-End 2026: Thank You',
  description: 'An anonymous year-end survey for the Roavion team.',
  robots: { index: false, follow: false, nocache: true },
};

export default function YearEndSurveyPage() {
  return <YearEndSurvey />;
}
