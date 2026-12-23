import React from 'react';
import { render, screen } from '@testing-library/react';
import ShipsFromCard from './ShipsFromCard';

it.each([null, undefined])('nothing when the server sends nothing (%s)', (info) => {
  expect(render(<ShipsFromCard info={info} />).container).toBeEmptyDOMElement();
});

it("prints the server's words", () => {
  render(<ShipsFromCard info={{ confirmed: true, from: 'Partner warehouse, Delhi', to: 'Kochi, Kerala', note: '' }} />);
  expect(screen.getByTestId('ships-from')).toHaveTextContent('Ships from:Partner warehouse, DelhiShips to:Kochi, Kerala');
});

it('lists the items when they leave from different places', () => {
  render(<ShipsFromCard itemNames={{ a: 'Light bar' }} info={{
    from: 'Partner warehouse, Delhi and Partner warehouse, Mumbai', to: '', note: 'Two parcels.',
    items: [{ itemId: 'a', from: 'Partner warehouse, Delhi' }, { itemId: 'gone', from: 'Partner warehouse, Mumbai' }],
  }} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('listitem')).toHaveTextContent('Light bar: Partner warehouse, Delhi');
  expect(screen.queryByText('Ships to:')).toBeNull();
});
