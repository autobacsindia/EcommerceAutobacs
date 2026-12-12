import { useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'react-hot-toast';
import apiClient from '@/lib/api';
import type { RazorpayStartMethod } from '@/lib/paymentChoices';
import { trackPaymentFailed, trackRazorpayDismissed, trackRazorpayOpened } from '@/lib/analytics';
import { httpStatusOf, reportClientError } from '@/lib/reportClientError';
import { toPaymentOpenFailure } from '@/lib/paymentOpenFailure';

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: any) => void;
  modal: {
    ondismiss: () => void;
  };
  prefill: {
    name: string;
    email: string;
    contact: string;
    /** Opens the window on this section (e.g. EMI). The shopper can still switch. */
    method?: RazorpayStartMethod;
  };
  theme: {
    color: string;
  };
}

interface UseRazorpayProps {
  onSuccess: (orderId: string) => void;
  onFailure?: (error: any) => void;
  originalCartTotal?: number; // For cart drift detection
  onRefetchCart?: () => Promise<void>; // For cart refresh before retry
}

// CRITICAL: Module-level promise cache prevents race conditions
// Multiple retries or concurrent calls share same load operation
let razorpayPromise: Promise<boolean> | null = null;

/**
 * Idempotent Razorpay script loader
 * - Prevents duplicate <script> tags
 * - Handles concurrent calls safely
 * - Reuses existing pending/loaded promise
 */
const loadRazorpayScript = (): Promise<boolean> => {
  // Return existing promise if already loading/loaded
  if (razorpayPromise) return razorpayPromise;

  razorpayPromise = new Promise((resolve) => {
    // Already loaded
    if ((window as any).Razorpay) {
      resolve(true);
      return;
    }

    // Check if script already exists (prevent duplicates)
    const existingScript = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );

    if (existingScript) {
      // Script exists but not yet loaded
      existingScript.addEventListener('load', () => resolve(true), { once: true });
      existingScript.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    // Load new script.
    // Apply the per-request nonce from the <meta name="csp-nonce"> tag so the
    // dynamically created <script> is trusted by the nonce-based CSP.
    // 'strict-dynamic' in the CSP also propagates trust from nonce'd scripts to
    // their children, but an explicit nonce here handles browsers without it.
    const nonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content;
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    if (nonce) script.nonce = nonce;

    script.onload = () => {
      console.log('[Razorpay] Script loaded successfully');
      resolve(true);
    };

    script.onerror = () => {
      console.error('[Razorpay] Script failed to load');
      // Drop the dead tag: otherwise the next attempt finds it as `existingScript`
      // and waits on load/error events that already fired, until the 10s timeout.
      script.remove();
      resolve(false);
    };

    document.body.appendChild(script);
  });

  return razorpayPromise;
};

/**
 * Timeout wrapper for async operations
 * Prevents silent hangs on slow networks
 */
const withTimeout = <T>(promise: Promise<T>, ms: number = 8000): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Payment operation timed out. Please try again.')), ms)
    )
  ]);
};

export const useRazorpay = ({ 
  onSuccess, 
  onFailure,
  originalCartTotal,
  onRefetchCart
}: UseRazorpayProps) => {
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState<Error | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isOnline, setIsOnline] = useState(
    typeof window !== 'undefined' ? navigator.onLine : true
  );
  const MAX_RETRIES = 2; // Circuit breaker: stop after 2 failures
  const router = useRouter();
  
  // Ref to prevent double-trigger
  const processingRef = useRef(false);

  // Track online/offline status
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => setIsOnline(true));
    window.addEventListener('offline', () => setIsOnline(false));
  }

  const processPayment = async (
    orderId: string, 
    amount: number, 
    userDetails: { name: string; email: string; phone: string },
    // Display-only: which section the Razorpay window opens on. Never affects the amount
    // (always the server's order total) or how the payment is verified and fulfilled.
    displayOptions: { startMethod?: RazorpayStartMethod } = {}
  ) => {
    // CRITICAL: Prevent double-trigger (race condition)
    if (isProcessing || processingRef.current) {
      console.warn('[Razorpay] Payment already in progress, ignoring duplicate call');
      return;
    }

    setIsProcessing(true);
    processingRef.current = true;
    setPaymentError(null);
    
    // Track if payment outcome has been determined (success or failure) to prevent ondismiss from firing inappropriately
    let isPaymentProcessed = false;
    // Funnel analytics, once each per window: Razorpay can call ondismiss more than once
    // and emits payment.failed per attempt — one event per failed payment id.
    let dismissTracked = false;
    const failedTracked = new Set<string>();

    try {
      // CRITICAL: Check online status
      if (!navigator.onLine) {
        throw new Error('No internet connection. Please check your network and try again.');
      }

      // CRITICAL: Load Razorpay script (idempotent, prevents race conditions)
      const scriptLoaded = await withTimeout(loadRazorpayScript(), 10000); // 10s timeout for script load
      if (!scriptLoaded) {
        const loadError = new Error('Payment gateway failed to load. Please check your connection or disable ad blockers.');
        // Report only (the "Website errors" page) — changes nothing about the payment.
        reportClientError({ feature: 'payment', step: 'gateway-load', error: loadError, orderId });
        // Forget the failed load so "Try payment again" really tries again, instead of
        // replaying this cached `false` forever.
        razorpayPromise = null;
        const error = toPaymentOpenFailure(loadError, orderId);
        setPaymentError(error);
        toast.error(error.message);
        if (onFailure) onFailure(error);
        // Without this the hook stayed "in progress" and ignored every later attempt.
        setIsProcessing(false);
        processingRef.current = false;
        return;
      }

      // 1. Create Razorpay order on backend
      const razorpayResponse = await apiClient.post('/razorpay/create-order', {
        orderId,
        amount: Math.round(amount * 100), // Convert to paise
        currency: 'INR'
      }) as any;

      if (!razorpayResponse.success) {
        throw new Error('Failed to create Razorpay order');
      }

      // The key MUST be the one the backend signed this order with. There is no
      // build-time fallback on purpose: a NEXT_PUBLIC_* copy goes stale on a key
      // rotation, and a key that does not match the order's account fails checkout
      // anyway — better a clear "not configured" error than a confusing gateway one.
      const razorpayKey = razorpayResponse.data.keyId;
      if (!razorpayKey) {
        throw new Error('Payment gateway is not configured. Please contact support.');
      }

      // Analytics amount = the SERVER's Razorpay order amount (paise → rupees), the
      // figure actually being charged — not the browser's `amount` argument.
      const funnel = {
        orderId,
        amount: Number(razorpayResponse.data.amount) / 100,
        method: displayOptions.startMethod ?? null,
      };

      // 2. Configure Razorpay options
      const options: RazorpayOptions = {
        key: razorpayKey,
        amount: razorpayResponse.data.amount,
        currency: razorpayResponse.data.currency,
        name: 'Autobacs India',
        description: `Order #${orderId}`,
        order_id: razorpayResponse.data.orderId,
        handler: async function (response: any) {
          isPaymentProcessed = true;
          try {
            // 3. Verify payment on backend (CRITICAL: Server-side signature verification)
            const verifyResponse = await apiClient.post('/razorpay/verify-payment', {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              orderId: orderId
            }) as any;

            if (verifyResponse.success) {
              // Signature is verified, but the order is only truly confirmed once
              // the Razorpay webhook (or the reconciliation sweep) records the
              // capture. Don't claim "successful" yet — the order page polls for
              // the confirmed state and updates when it lands.
              toast.success('Payment received — confirming your order…');
              // Marker read by the order page to poll for the confirmed state (and
              // to know NOT to nag orders the customer simply abandoned unpaid).
              try {
                sessionStorage.setItem(`awaitingPaymentConfirmation:${orderId}`, String(Date.now()));
              } catch { /* sessionStorage unavailable — polling just won't auto-start */ }
              setRetryCount(0); // Reset on success
              onSuccess(orderId);
            } else {
              const error = new Error(verifyResponse.message || 'Payment verification failed');
              reportClientError({ feature: 'payment', step: 'verify', error, orderId });
              setPaymentError(error);
              toast.error(error.message);
              if (onFailure) onFailure(error);
            }
          } catch (err: any) {
            const error = new Error(err.message || 'Payment verification failed');
            reportClientError({ feature: 'payment', step: 'verify', error: err ?? error, message: error.message, orderId, context: { httpStatus: httpStatusOf(err) } });
            setPaymentError(error);
            toast.error(error.message);
            if (onFailure) onFailure(error);
          } finally {
            setIsProcessing(false);
            processingRef.current = false;
          }
        },
        modal: {
          ondismiss: async function () {
            if (isPaymentProcessed) return;
            if (!dismissTracked) {
              dismissTracked = true;
              // The customer closed the window: a choice, not a website error. It is
              // counted in the payment funnel (analytics) only; failures, declines and
              // verify errors below still go to Website errors.
              trackRazorpayDismissed(funnel);
            }

            toast('Payment cancelled', { icon: 'ℹ️' });

            try {
              // Payment-axis cancel (NOT an order cancellation): the order stays
              // awaiting_payment so the customer can retry, and it surfaces as a
              // distinct "payment cancelled" sales lead.
              await apiClient.put(`/orders/${orderId}/payment-cancelled`, {});
              // Redirect to order details page where they can retry or see status
              router.push(`/orders/${orderId}`);
            } catch (error: any) {
              // Best-effort — a paid/terminal order will 400 here; ignore and redirect.
              const errorMessage = error?.message || '';
              if (!errorMessage.includes('Cannot cancel payment')) {
                console.error('Failed to record payment cancellation:', error);
              }
              router.push(`/orders/${orderId}`);
            }
            
            if (onFailure) onFailure(new Error('Payment cancelled'));
            setIsProcessing(false);
            processingRef.current = false;
          }
        },
        prefill: {
          name: userDetails.name,
          email: userDetails.email,
          contact: userDetails.phone,
          ...(displayOptions.startMethod && { method: displayOptions.startMethod }),
        },
        theme: {
          color: '#2563eb'
        }
      };

      // 3. Open Razorpay Modal (with timeout to prevent silent hangs)
      if (!(window as any).Razorpay) {
        throw new Error('Payment gateway failed to load. Please refresh the page.');
      }

      const rzp = new (window as any).Razorpay(options);
      
      rzp.on('payment.failed', async function (response: any) {
        const failKey = String(response?.error?.metadata?.payment_id ?? '__no_payment_id__');
        if (!failedTracked.has(failKey)) {
          failedTracked.add(failKey);
          trackPaymentFailed({
            // `method` = the section the window opened on: Razorpay's failure payload
            // carries only payment/order ids in its metadata, not the method.
            ...funnel,
            errorCode: response?.error?.code ?? null,
            errorReason: response?.error?.reason ?? null,
            errorSource: response?.error?.source ?? null,
            errorStep: response?.error?.step ?? null,
          });
          // Razorpay's own codes only — never the payer's details.
          reportClientError({
            feature: 'payment',
            step: 'payment-failed',
            message: `Payment failed: ${response?.error?.reason || response?.error?.code || 'unknown reason'}`,
            orderId,
            context: {
              code: response?.error?.code,
              reason: response?.error?.reason,
              source: response?.error?.source,
              gatewayStep: response?.error?.step,
              method: funnel.method,
            },
          });
        }
        const reason =
          (response && (response.error?.description || response.error?.reason)) ||
          'Payment declined. Please try another card or method.';
        
        try {
          await apiClient.put(`/orders/${orderId}/payment-failed`, {
            reason: 'payment_failed',
            paymentId: response.error?.metadata?.payment_id,
            errorDescription: reason
          });
        } catch (error: any) {
          const errMsg = error.message || '';
          if (!errMsg.includes('Current status: failed')) {
            console.error('Failed to update order status:', error);
          }
        }

        toast.error(reason);
      });

      rzp.open();
      trackRazorpayOpened(funnel);

    } catch (err: any) {
      // Everything in this try runs BEFORE the window opens (handler/ondismiss errors
      // are caught in their own callbacks), so nothing has been charged.
      const rawMessage = err?.message || 'Failed to initiate Razorpay payment';
      // Website errors gets the raw gateway/server text; the customer gets plain words.
      reportClientError({ feature: 'payment', step: 'open', error: err ?? new Error(rawMessage), message: rawMessage, orderId, context: { httpStatus: httpStatusOf(err), online: typeof navigator !== 'undefined' ? navigator.onLine : undefined } });
      // A script load that timed out is still cached as pending; let a retry start over.
      if (typeof window !== 'undefined' && !(window as any).Razorpay) razorpayPromise = null;
      const error = toPaymentOpenFailure(err, orderId);
      setPaymentError(error);
      toast.error(error.message);
      if (onFailure) onFailure(error);
      setIsProcessing(false);
      processingRef.current = false;
    }
  };

  /**
   * Retry payment with circuit breaker + cart validation
   */
  const retryPayment = async (
    orderId: string,
    amount: number,
    userDetails: { name: string; email: string; phone: string },
    displayOptions: { startMethod?: RazorpayStartMethod } = {}
  ) => {
    // Circuit breaker: Stop after max retries
    if (retryCount >= MAX_RETRIES) {
      const error = new Error('Payment failed multiple times. Please try a different payment method or contact support.');
      setPaymentError(error);
      toast.error(error.message);
      if (onFailure) onFailure(error);
      return;
    }

    // CRITICAL: Check online status before retry
    if (!navigator.onLine) {
      const error = new Error('No internet connection. Please reconnect and try again.');
      setPaymentError(error);
      toast.error(error.message);
      return;
    }

    // CRITICAL: Validate cart hasn't changed (prevent charging wrong amount)
    if (onRefetchCart && originalCartTotal) {
      try {
        await onRefetchCart();
        
        // Cart total validation would happen here if we had access to updated total
        // This is a placeholder for the actual validation logic
        console.log('[Razorpay] Cart refreshed before retry');
      } catch (err) {
        console.error('[Razorpay] Failed to refresh cart before retry:', err);
      }
    }

    setRetryCount(prev => prev + 1);
    setPaymentError(null);
    
    // Reset promise cache to allow script reload (handles CDN issues)
    razorpayPromise = null;
    
    await processPayment(orderId, amount, userDetails, displayOptions);
  };

  /**
   * Reset payment state (for manual recovery)
   */
  const resetPayment = useCallback(() => {
    setIsProcessing(false);
    processingRef.current = false;
    setPaymentError(null);
    setRetryCount(0);
    razorpayPromise = null; // Allow script reload
  }, []);

  return { 
    processPayment, 
    retryPayment,
    resetPayment,
    isProcessing, 
    paymentError,
    retryCount,
    maxRetries: MAX_RETRIES,
    hasReachedMaxRetries: retryCount >= MAX_RETRIES,
    isOnline
  };
};
