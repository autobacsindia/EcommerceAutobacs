import { render, screen } from '@testing-library/react';
import MakeModels from './MakeModels';
import { vehicleService } from '@/services/vehicleService';

jest.mock('@/services/vehicleService', () => ({
  vehicleService: { getAllVehicles: jest.fn() },
}));
jest.mock('@/components/vehicles/VehicleImage', () => ({ __esModule: true, default: () => null }));

const getAll = vehicleService.getAllVehicles as jest.Mock;
beforeEach(() => jest.clearAllMocks());

describe('MakeModels (/vehicles/[make])', () => {
  it('renders the server-provided models as /vehicles/<make>/<model> links on first render, without fetching', () => {
    render(
      <MakeModels
        make="toyota"
        initialVehicles={[
          { _id: '1', make: 'Toyota', model: 'Camry', slug: 'toyota-camry' },
          { _id: '2', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux' },
        ]}
      />,
    );
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href')).filter((h) => h?.startsWith('/vehicles/Toyota/'));
    expect(hrefs).toEqual(['/vehicles/Toyota/Camry', '/vehicles/Toyota/Hilux']);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Toyota models');
    expect(getAll).not.toHaveBeenCalled();
  });

  it('falls back to loading the list itself when the server could not', async () => {
    getAll.mockResolvedValue([
      { _id: '3', make: 'Mahindra', model: 'Thar', slug: 'mahindra-thar' },
      { _id: '4', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux' },
    ]);
    render(<MakeModels make="Mahindra" initialVehicles={null} />);
    expect(await screen.findByRole('link', { name: /Thar/ })).toHaveAttribute('href', '/vehicles/Mahindra/Thar');
    expect(screen.queryByRole('link', { name: /Hilux/ })).toBeNull();
  });
});
