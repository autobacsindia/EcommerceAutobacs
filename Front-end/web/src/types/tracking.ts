// Types for order tracking functionality

import type { ShipsFromInfo } from '@/components/orders/ShipsFromCard';
import type { InstallationStep } from '@/components/orders/InstallationSteps';
import type { OrderMomentData } from '@/components/orders/orderMomentCopy';

export interface TrackingEvent {
  timestamp: string;
  status: EventStatus;
  location: string;
  description: string;
  scannedBy?: string;
}

export type EventStatus = 
  | 'label_created'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'failed_delivery'
  | 'returned'
  | 'exception';

// Fulfillment axis (Phase 2). Legacy values retained for historical orders and
// existing comparisons; the payment axis lives separately in paymentStatus.
export type OrderStatus =
  | 'awaiting_payment'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'returned'
  | 'cancelled'
  | 'pending'
  | 'confirmed'
  | 'refunded'
  | 'failed';

export interface Carrier {
  name: string;
  code: string;
  trackingUrl: string;
}

export interface TrackingDestination {
  city: string;
  state: string;
  postalCode: string;
}

export interface TrackingData {
  success: boolean;
  /** The customer-facing order ID, "AB-1A2B3C4D" (absent on older backends). */
  orderNumber?: string;
  trackingNumber: string;
  carrier: Carrier;
  currentStatus: OrderStatus;
  /** null until a date is known (the server never sends an unparseable value). */
  estimatedDelivery: string | null;
  destination: Partial<TrackingDestination>;
  events: TrackingEvent[];
  /**
   * The order-moment picture, chosen by the server from confirmed order state.
   * Public payload: key, refundDue, returnStep, late.dueDay only — never an amount.
   */
  moment?: OrderMomentData | null;
  /** Ships from / to, city only (server's words). Absent while switched off. */
  shipsFrom?: ShipsFromInfo | null;
  installation?: InstallationStep[] | null;
}

export interface CarrierInfo {
  name: string;
  code: string;
  estimatedDeliveryDays: number;
  logoUrl?: string;
  trackingUrlPattern?: string;
}

export interface TrackingAPIResponse {
  success: boolean;
  trackingNumber?: string;
  carrier?: Carrier;
  currentStatus?: OrderStatus;
  estimatedDelivery?: string;
  destination?: TrackingDestination;
  events?: TrackingEvent[];
  moment?: OrderMomentData | null;
  /** Ships from / to, city only (server's words). Absent while switched off. */
  shipsFrom?: ShipsFromInfo | null;
  installation?: InstallationStep[] | null;
  orderNumber?: string;
  message?: string;
}

export interface CarriersAPIResponse {
  success: boolean;
  carriers: CarrierInfo[];
}
