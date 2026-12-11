import React from 'react';
import { render, screen } from '@testing-library/react';
import VehicleCards from './VehicleCards';

const vehicles = [
  { _id: 'v1', make: 'Toyota', model: 'Fortuner', slug: 'toyota-fortuner' },
  { _id: 'v2', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux' },
];

describe('VehicleCards model years', () => {
  it('shows the years for a vehicle that has them', () => {
    render(<VehicleCards vehicles={vehicles} yearLabels={new Map([['v1', '2016 onwards']])} />);
    const years = screen.getAllByTestId('vehicle-fit-years');
    expect(years).toHaveLength(1);
    expect(years[0].textContent).toBe('Model years: 2016 onwards');
  });

  it('works exactly as before when no years are known', () => {
    render(<VehicleCards vehicles={vehicles} />);
    expect(screen.queryByTestId('vehicle-fit-years')).toBeNull();
    expect(screen.getByText('Toyota Fortuner')).toBeTruthy();
    expect(screen.getByText('Toyota Hilux')).toBeTruthy();
  });
});

describe('VehicleCards photo', () => {
  it('a vehicle without a photo gets the branded "Photo coming soon" tile, not the product placeholder', () => {
    const { container } = render(<VehicleCards vehicles={[vehicles[0]]} />);
    expect(screen.getByText('Photo coming soon')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Toyota Fortuner' })).toBeTruthy();
    expect(container.innerHTML).not.toContain('fallback-product');
  });

  it('a vehicle with a photo shows it', () => {
    render(
      <VehicleCards
        vehicles={[{ ...vehicles[1], image: { url: 'https://img.autobacsindia.com/v/hilux.jpg', alt: 'Hilux' } }]}
      />,
    );
    const img = screen.getByAltText('Hilux') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://img.autobacsindia.com/v/hilux.jpg');
    expect(screen.queryByText('Photo coming soon')).toBeNull();
  });

  it('links each card to its /vehicles page', () => {
    render(<VehicleCards vehicles={vehicles} />);
    const links = screen.getAllByRole('link', { name: 'Shop parts for this vehicle' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/vehicles/Toyota/Fortuner', '/vehicles/Toyota/Hilux']);
  });
});
