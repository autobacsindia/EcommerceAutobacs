import { render, screen } from '@testing-library/react';
import MyLevelLink from './MyLevelLink';

let me: { data?: unknown } = {};
jest.mock('@/hooks/queries/useIncentives', () => ({ useMyIncentives: () => me }));

it('shows the level reached and opens My Roav Points', () => {
  me = { data: { slab: 'Turbo', next: { name: 'Nitro', minPoints: 67300, pointsToGo: 1200 } } };
  render(<MyLevelLink />);
  const link = screen.getByRole('link', { name: 'Your level: Turbo. 1,200 points to Nitro.' });
  expect(link).toHaveAttribute('href', '/team/roav-points');
  expect(link).toHaveTextContent('Turbo');
});

it('below the first level it says how far away that is', () => {
  me = { data: { slab: null, next: { name: 'Crank', minPoints: 11500, pointsToGo: 3785 } } };
  render(<MyLevelLink />);
  expect(screen.getByRole('link')).toHaveTextContent('3,785 points to Crank');
});

it('the top level, and nothing at all while loading or without figures', () => {
  me = { data: { slab: 'Apex', next: null } };
  const { rerender, container } = render(<MyLevelLink />);
  expect(screen.getByRole('link', { name: 'Your level: Apex. Top level reached.' })).toBeInTheDocument();
  me = {};
  rerender(<MyLevelLink />);
  expect(container).toBeEmptyDOMElement();
});
