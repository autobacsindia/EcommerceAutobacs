import { render, screen } from '@testing-library/react';
import PersonResultCard from './PersonResultCard';

const base = { photo: '/images/survey/herald.webp', role: 'Executive Officer', accent: '#0B7A3E', soft: '#C7EED6', min: 3 };

it('shows each question as average stars, with no vote counts', () => {
  render(
    <PersonResultCard
      {...base}
      person={{ name: 'Herald', supportive: { average: 4.4 }, reliable: { average: 4.1 }, best: ['Calm under pressure.'], better: [] }}
    />,
  );
  expect(screen.getByRole('img', { name: /Supportive when you needed help: 4\.4 out of 5/ })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Reliable: follows through on commitments: 4\.1 out of 5/ })).toBeInTheDocument();
  expect(screen.getByText(/Calm under pressure\./)).toBeInTheDocument();
  expect(screen.getByText('Executive Officer')).toBeInTheDocument();
  expect(screen.queryByText(/vote|rated by|repl(y|ies)/i)).not.toBeInTheDocument();
});

it('keeps written answers locked until enough people answered, and shows a dash with no ratings', () => {
  render(
    <PersonResultCard {...base} person={{ name: 'Sachin', supportive: { average: null }, reliable: { average: null }, best: null, better: null }} />,
  );
  expect(screen.getAllByText(/Shown once at least 3 people have answered/)).toHaveLength(2);
  expect(screen.getByRole('img', { name: /Supportive when you needed help: no ratings yet/ })).toBeInTheDocument();
  expect(screen.getAllByText('—')).toHaveLength(2);
});
