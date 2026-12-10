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
