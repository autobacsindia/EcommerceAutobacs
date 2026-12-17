import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import RegisterPage from './RegisterClient';
import { useAuth } from '@/context/AuthContext';
import { navigateTo } from '@/lib/utils/navigation';

// Mock next/navigation
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
  // The page reads ?redirect= and ?offer= from the URL.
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
  ...jest.requireActual('lucide-react'),
  Loader2: () => <span data-testid="loader">Loading...</span>,
  AlertCircle: () => <span data-testid="alert-icon">!</span>,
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

describe('RegisterPage', () => {
  const mockRegister = jest.fn();
  const mockClearError = jest.fn();

  // Restore real timers even if a fake-timer test fails midway.
  afterEach(() => jest.useRealTimers());

  beforeEach(() => {
    jest.clearAllMocks();
    // Default mock implementation
    (useAuth as jest.Mock).mockReturnValue({
      register: mockRegister,
      error: null,
      clearError: mockClearError,
    });
  });

  it('renders register form correctly', () => {
    render(<RegisterPage />);
    
    expect(screen.getByRole('heading', { name: 'Create Account' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Your name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Re-enter password/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue/i })).toBeInTheDocument();
  });

  it('validates required fields', async () => {
    render(<RegisterPage />);
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Enter your name')).toBeInTheDocument();
      expect(screen.getByText('Enter your email')).toBeInTheDocument();
      expect(screen.getByText('Enter your password')).toBeInTheDocument();
    });
    
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('validates password length', async () => {
    render(<RegisterPage />);
    
    const passwordInput = screen.getByLabelText(/^Password$/i);
    fireEvent.change(passwordInput, { target: { value: '123' } });
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Password must be at least 6 characters')).toBeInTheDocument();
    });
    
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('validates password match', async () => {
    render(<RegisterPage />);
    
    const passwordInput = screen.getByLabelText(/^Password$/i);
    const confirmPasswordInput = screen.getByLabelText(/Re-enter password/i);
    
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    fireEvent.change(confirmPasswordInput, { target: { value: 'password456' } });
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Passwords do not match')).toBeInTheDocument();
    });
    
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('calls register and redirects on success', async () => {
    // The page shows a "check your email" confirmation, then redirects after 2s.
    jest.useFakeTimers();
    render(<RegisterPage />);
    
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: 'Test User' } });
    fireEvent.change(screen.getByLabelText(/^Email$/i), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'password123' } });
    fireEvent.change(screen.getByLabelText(/Re-enter password/i), { target: { value: 'password123' } });
    fireEvent.click(screen.getByLabelText(/^Personal/));
    
    const submitButton = screen.getByRole('button', { name: /Continue/i });
    await act(async () => {
      fireEvent.click(submitButton);
    });

    expect(mockRegister).toHaveBeenCalledWith('Test User', 'test@example.com', 'password123', { accountType: 'personal' });
    expect(screen.getByText(/Account created!/)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();

    act(() => { jest.advanceTimersByTime(2000); });
    // A new account lands on its profile (owner, 2026-12-17).
    expect(mockPush).toHaveBeenCalledWith('/profile');
  });

  it('displays auth error from context', () => {
    (useAuth as jest.Mock).mockReturnValue({
      register: mockRegister,
      error: 'User already exists',
      clearError: mockClearError,
    });

    render(<RegisterPage />);
    
    expect(screen.getByText('User already exists')).toBeInTheDocument();
  });

  it('handles social login redirection', () => {
    render(<RegisterPage />);
    
    const googleButton = screen.getByRole('button', { name: /Google/i });
    fireEvent.click(googleButton);

    expect(navigateTo).toHaveBeenCalledWith(expect.stringContaining('/auth/google'));
  });

  // ── Business or personal? (owner 2026-11-30) ─────────────────────────────
  const fillBasics = () => {
    fireEvent.change(screen.getByLabelText(/Your name/i), { target: { value: 'Test User' } });
    fireEvent.change(screen.getByLabelText(/^Email$/i), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'password123' } });
    fireEvent.change(screen.getByLabelText(/Re-enter password/i), { target: { value: 'password123' } });
  };

  it('asks business or personal: no answer → not sent', async () => {
    render(<RegisterPage />);
    fillBasics();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue/i })); });
    expect(screen.getByText('Choose Personal or Business')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('business: company name + a GSTIN that fails its check digit are caught before sending', async () => {
    render(<RegisterPage />);
    fillBasics();
    fireEvent.click(screen.getByLabelText(/^Business/));
    fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: '27AAPFU0939F1ZW' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue/i })); });
    expect(screen.getByText(/company name/i, { selector: 'p' })).toBeInTheDocument();
    expect(screen.getAllByText(/check-digit/).length).toBeGreaterThan(0);
    expect(mockRegister).not.toHaveBeenCalled();
  });

  it('business: sends the company details, GSTIN upper-cased', async () => {
    render(<RegisterPage />);
    fillBasics();
    fireEvent.click(screen.getByLabelText(/^Business/));
    fireEvent.change(screen.getByLabelText(/Company name/), { target: { value: ' ABC Motors Pvt Ltd ' } });
    fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: '27aapfu0939f1zv' } });
    expect(screen.getByText(/Valid GSTIN · Maharashtra/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue/i })); });
    expect(mockRegister).toHaveBeenCalledWith('Test User', 'test@example.com', 'password123', {
      accountType: 'business',
      business: { legalName: 'ABC Motors Pvt Ltd', gstin: '27AAPFU0939F1ZV' },
    });
  });
});
