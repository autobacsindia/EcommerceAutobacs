import { render, screen } from '@testing-library/react';
import InstallationSteps from './InstallationSteps';

it('shows each step with where it is, in words as well as colour', () => {
  render(<InstallationSteps steps={[
    { key: 'found', label: 'Installer found', state: 'done' },
    { key: 'availability_confirmed', label: 'Agreeing a date with you', state: 'now' },
    { key: 'completed', label: 'Installing your product', state: 'later' },
  ]} />);
  expect(screen.getByRole('region', { name: 'Your installation' })).toBeInTheDocument();
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Installer foundDone', 'Agreeing a date with youIn progress', 'Installing your productTo come',
  ]);
});

it.each([undefined, null, []])('shows nothing when the server sends %p', (steps) => {
  const { container } = render(<InstallationSteps steps={steps} />);
  expect(container).toBeEmptyDOMElement();
});
