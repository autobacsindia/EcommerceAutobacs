/**
 * The anonymous year-end staff survey lives at /thank-you-2026.
 *
 * On that path the site's own chrome (header, footer, chat bubbles, pop-ups) is
 * hidden, and — more importantly — session recorders (LogRocket, PostHog) never
 * start, so nobody can replay someone filling the survey in. Every place that
 * needs the check imports this one function.
 */
export const SURVEY_PATH = '/thank-you-2026';

export function isSurveyPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.replace(/\/+$/, '') || '/';
  return p === SURVEY_PATH || p.startsWith(`${SURVEY_PATH}/`);
}
