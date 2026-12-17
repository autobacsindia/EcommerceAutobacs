import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import AccountTypeCard from './AccountTypeCard';

let mockUser: any = null;
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: mockUser, refreshUser: jest.fn() }) }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { put: jest.fn() } }));

describe('AccountTypeCard (profile)', () => {
  it('asks a personal customer nothing — the choice lives at the order step', () => {
    mockUser = { role: 'customer', accountType: 'individual' };
    const { container } = render(<AccountTypeCard />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText(/make this a business account/i)).not.toBeInTheDocument();
  });

  it('a business account sees its GST details, worded "Business", never "B2B"', () => {
    mockUser = { role: 'customer', accountType: 'enterprise', business: { legalName: 'Acme Motors Pvt Ltd', gstin: '32AAPFU0939F1ZV' } };
    render(<AccountTypeCard />);
    expect(screen.getByText('Business account')).toBeInTheDocument();
    expect(screen.getByText('32AAPFU0939F1ZV')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit gst details/i })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bB2[BC]\b/);
  });

  it('staff see no card', () => {
    mockUser = { role: 'staff', accountType: 'individual' };
    const { container } = render(<AccountTypeCard />);
    expect(container).toBeEmptyDOMElement();
  });
});
