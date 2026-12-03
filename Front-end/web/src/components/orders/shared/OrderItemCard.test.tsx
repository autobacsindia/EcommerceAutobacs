import { render, screen } from '@testing-library/react';
import OrderItemCard from './OrderItemCard';

// An order is a financial record: it shows what was bought, as snapshotted when it
// was placed — not whatever the product is called or looks like today.
describe('OrderItemCard', () => {
  const base = { _id: 'i1', quantity: 1, price: 999 };
  const live = { _id: 'p1', name: 'Renamed Wax 2027', price: 1299, images: [{ url: 'https://cdn.example/new.jpg' }] };

  it('shows the snapshotted name and photo, not the live product’s', () => {
    render(<OrderItemCard item={{ ...base, name: 'Carnauba Wax 500ml', image: 'https://cdn.example/old.jpg', product: live }} />);
    expect(screen.getByText('Carnauba Wax 500ml')).toBeInTheDocument();
    expect(screen.queryByText('Renamed Wax 2027')).not.toBeInTheDocument();
    expect(screen.getByRole('img').getAttribute('src')).toContain('old.jpg');
  });

  it('falls back to the live product only when the order has no snapshot', () => {
    render(<OrderItemCard item={{ ...base, product: live }} />);
    expect(screen.getByText('Renamed Wax 2027')).toBeInTheDocument();
    expect(screen.getByRole('img').getAttribute('src')).toContain('new.jpg');
  });

  it('shows the variant bought, so two lines of one product look different', () => {
    render(<OrderItemCard item={{ ...base, name: 'Mat', variantLabel: 'Beige', product: live }} />);
    expect(screen.getByText('Beige')).toBeInTheDocument();
  });
});
