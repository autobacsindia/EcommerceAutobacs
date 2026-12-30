// Utility functions for Autobacs India

import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { closeSymbolGap } from '@/lib/closeSymbolGap';

/**
 * Merge Tailwind CSS classes with proper override handling
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Sanitize a post-auth redirect target to an internal, same-origin path.
 * Guards against open-redirect: only single-slash-rooted relative paths are
 * allowed (rejects absolute URLs like `https://evil.com` and protocol-relative
 * `//evil.com`). Returns the path if safe, otherwise `null`.
 */
export function safeInternalPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

/**
 * Build the sign-in URL that returns the customer to where they were.
 *
 * `target` goes through `safeInternalPath`, so an unsafe or absent value degrades to a
 * bare `/login` rather than smuggling an off-site redirect into the query string. `/`
 * is dropped too — it is already the login page's default destination, and carrying it
 * only makes the URL noisier.
 */
export function loginHref(target?: string | null): string {
  const safe = safeInternalPath(target);
  if (!safe || safe === '/') return '/login';
  return `/login?redirect=${encodeURIComponent(safe)}`;
}

/**
 * Format currency for display
 */
export function formatCurrency(amount: number, currency: string = 'INR'): string {
  return closeSymbolGap(new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
  }).format(amount));
}

/**
 * Format date for display
 */
export function formatDate(date: string | Date, format: 'short' | 'long' = 'short'): string {
  const dateObj = typeof date === 'string' ? new Date(date) : date;
  
  if (format === 'long') {
    return dateObj.toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }
  
  return dateObj.toLocaleDateString('en-IN');
}

/**
 * Truncate text with ellipsis
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + '...';
}

/**
 * Debounce function for search inputs
 */
export function debounce<T extends (...args: any[]) => any>(
  func: T,
  wait: number
): (...args: Parameters<T>) => void {
  let timeout: NodeJS.Timeout;
  
  return function executedFunction(...args: Parameters<T>) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

/**
 * Calculate cart total
 */
export function calculateCartTotal(items: any[]): number {
  return items.reduce((total, item) => {
    return total + (item.price * item.quantity);
  }, 0);
}

/**
 * Generate slug from text
 */
export function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Validate email format
 */
export function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

/**
 * Get initials from name
 */
export function getInitials(name: string): string {
  return name
    .split(' ')
    .map(word => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

/**
 * Validate a dialable Indian mobile number. Tolerates +91/91/0 prefixes and
 * separators, then checks the remaining 10 digits form a real mobile
 * (starts 6-9). Mirrors the backend order validator and the CRM's normalizePhone
 * so a number accepted at checkout survives lead normalization and stays callable.
 */
export function isValidIndianMobile(phone: string): boolean {
  // Only a +91 / 91 / 0 prefix may precede the 10 digits. Keeping "the last 10
  // digits of anything" let "1239876543210" through to an order.
  const digits = String(phone || '').replace(/\D/g, '');
  return /^(?:91|0)?[6-9]\d{9}$/.test(digits);
}

/**
 * An Indian PIN code: exactly 6 digits, the first one 1–9 (no PIN starts with 0).
 * THE one PIN rule for the storefront — cart, checkout address and the pay buttons
 * all use it. Mirrors isIndianPinCode in the backend order validator.
 */
export function isValidPinCode(pin: string | null | undefined): boolean {
  return /^[1-9]\d{5}$/.test(String(pin ?? '').trim());
}

/**
 * Check if value is empty
 */
export function isEmpty(value: any): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}
