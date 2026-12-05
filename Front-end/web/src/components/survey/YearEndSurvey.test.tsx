/**
 * @jest-environment node
 *
 * The welcome card must be in the server HTML. When it only appeared after the
 * page's JavaScript ran, staff on a slow phone connection saw a blank screen.
 */
import { renderToString } from 'react-dom/server';
import YearEndSurvey from './YearEndSurvey';
import { INTRO_TITLE } from './surveyContent';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: jest.fn() } }));

it('renders the welcome card on the server, before any JavaScript runs', () => {
  const html = renderToString(<YearEndSurvey />);
  expect(html).toContain(INTRO_TITLE.replace(/&/g, '&amp;'));
  expect(html).not.toMatch(/opacity:0[;"]/);
});
