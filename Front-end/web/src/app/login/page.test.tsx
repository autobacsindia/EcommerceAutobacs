import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import LoginPage from './LoginClient';
import { useAuth } from '@/context/AuthContext';
import { navigateTo } from '@/lib/utils/navigation';

// Mock next/navigation
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

// Mock AuthContext
jest.mock('@/context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

// Mock useRateLimitTimer
jest.mock('@/lib/hooks/useRateLimitTimer', () => ({
  useRateLimitTimer: () => null,
}));

// Mock navigation utility
jest.mock('@/lib/utils/navigation', () => ({
  navigateTo: jest.fn(),
}));

// Mock icons
jest.mock('lucide-react', () => ({
  Loader2: () => <span data-testid="loader">Loading...</span>,
  AlertCircle: () => <span data-testid="alert-icon">!</span>,
  Eye: () => <span data-testid="eye-icon" />,
  EyeOff: () => <span data-testid="eye-off-icon" />,
}));

jest.mock('react-icons/fc', () => ({
  FcGoogle: () => <span data-testid="google-icon">G</span>,
}));

jest.mock('react-icons/fa', () => ({
  FaFacebook: () => <span data-testid="facebook-icon">F</span>,
}));

// Mock BrandLogo
jest.mock('@/components/layout/BrandLogo', () => {
  return function MockBrandLogo() {
    return <span data-testid="brand-logo">AutoBacs</span>;
  };
});

describe('LoginPage', () => {
  const mockLogin = jest.fn();
  const mockClearError = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    // Default mock implementation
    (useAuth as jest.Mock).mockReturnValue({
      login: mockLogin,
      error: null,
      clearError: mockClearError,
    });
  });

  it('renders login form correctly', () => {
    render(<LoginPage />);
    
    expect(screen.getByRole('heading', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Email or username/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue/i })).toBeInTheDocument();
    expect(screen.getByText('Google')).toBeInTheDocument();
    // Hidden until the server has a Facebook app: it only led to an error page.
    expect(screen.queryByText('Facebook')).not.toBeInTheDocument();
  });

  it('validates required fields', async () => {
    render(<LoginPage />);
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Enter your email or username')).toBeInTheDocument();
      expect(screen.getByText('Enter your password')).toBeInTheDocument();
    });
    
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('validates email format', async () => {
    render(<LoginPage />);
    
    const emailInput = screen.getByLabelText(/Email or username/i);
    // Must contain '@' to be judged as an email: without one it's a staff
    // username, and 'invalid-email' is a perfectly valid username.
    fireEvent.change(emailInput, { target: { value: 'invalid@email' } });
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    });
    
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('calls login and redirects on success', async () => {
    render(<LoginPage />);
    
    const emailInput = screen.getByLabelText(/Email or username/i);
    const passwordInput = screen.getByLabelText(/^Password$/i);
    
    fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    await act(async () => {
      fireEvent.click(submitButton);
    });

    expect(mockLogin).toHaveBeenCalledWith('test@example.com', 'password123');
    // No page to go back to: a customer lands on their profile (owner, 2026-12-17).
    expect(mockPush).toHaveBeenCalledWith('/profile');
  });

  it('a ?redirect= still wins over the profile (checkout gate round-trip)', async () => {
    render(<LoginPage redirect="/checkout" />);
    fireEvent.change(screen.getByLabelText(/Email or username/i), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'password123' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue/i })); });
    expect(mockPush).toHaveBeenCalledWith('/checkout');
  });

  it('staff with no redirect still land on their panel', async () => {
    mockLogin.mockResolvedValueOnce({ role: 'staff' });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText(/Email or username/i), { target: { value: 'staff@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'password123' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue/i })); });
    expect(mockPush).toHaveBeenCalledWith('/team');
  });

  it('displays auth error from context', () => {
    (useAuth as jest.Mock).mockReturnValue({
      login: mockLogin,
      error: 'Invalid credentials',
      clearError: mockClearError,
    });

    render(<LoginPage />);
    
    expect(screen.getByText('Invalid credentials')).toBeInTheDocument();
  });

  it('clears error on input change', () => {
    (useAuth as jest.Mock).mockReturnValue({
      login: mockLogin,
      error: 'Invalid credentials',
      clearError: mockClearError,
    });

    render(<LoginPage />);
    
    const emailInput = screen.getByLabelText(/Email or username/i);
    fireEvent.change(emailInput, { target: { value: 'new@example.com' } });
    
    expect(mockClearError).toHaveBeenCalled();
  });

  describe('?error= from the Google/Facebook callback', () => {
    it('explains a refused social sign-in for an existing account', () => {
      render(<LoginPage error="social_email_unverified" />);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'An account with this email already exists. Please sign in with your email and password.',
      );
    });

    it('shows fixed text for an unknown code and never echoes the URL', () => {
      render(<LoginPage error="Call 99999 to unlock your account" />);
      expect(screen.getByRole('alert')).toHaveTextContent("Sign-in didn't complete. Please try again.");
      expect(screen.queryByText(/99999/)).not.toBeInTheDocument();
    });

    it('shows nothing without a code', () => {
      render(<LoginPage />);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('goes away once the visitor starts typing', () => {
      render(<LoginPage error="google_cancelled" />);
      expect(screen.getByRole('alert')).toHaveTextContent('Google sign-in was cancelled');
      fireEvent.change(screen.getByLabelText(/Email or username/i), { target: { value: 'a@b.com' } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('handles social login redirection', () => {
    render(<LoginPage />);
    
    const googleButton = screen.getByRole('button', { name: /Google/i });
    fireEvent.click(googleButton);

    expect(navigateTo).toHaveBeenCalledWith(expect.stringContaining('/auth/google'));
  });
});
