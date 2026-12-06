/**
 * Procurement's tools.
 *   Shipping fee calculator  POST /supplier-enquiries/shipping-estimate { pin, weightKg, items }
 *     — the server works the charge out from the delivery zones (read only: it never
 *       touches an order or checkout). Procurement and the admin; it refuses everyone else.
 * The price calculator is pure arithmetic on the phone (lib/pricing.ts), as on RV web.
 */
import type { Http } from './http';
import { ApiError } from './http';

export type ShippingEstimate = {
  pin: string;
  weightKg: number;
  items: { productId: string; name: string; qty: number; weightKg: number | null }[];
  missingWeight: string[];
} & (
  | { found: true; zone: { name: string; type: string }; deliveryDays: { min: number | null; max: number | null };
      basePaise: number; perKgPaise: number; weightPaise: number; totalPaise: number }
  | { found: false; zonesConfigured: number }
);
export type ShippingInput = { pin: string; weightKg: string; items: { productId: string; qty: number }[] };

export interface ToolsApi {
  shippingEstimate(body: ShippingInput): Promise<ShippingEstimate>;
}

export function createToolsApi(http: Http): ToolsApi {
  return {
    shippingEstimate: async (body) => (await http.post<{ estimate: ShippingEstimate }>('/supplier-enquiries/shipping-estimate', body)).estimate,
  };
}

/** Demo (EXPO_PUBLIC_WS_MOCK=1): fixed made-up rates, nothing sent anywhere. */
export function createMockToolsApi(): ToolsApi {
  return {
    async shippingEstimate({ pin, weightKg }) {
      await new Promise((r) => setTimeout(r, 250));
      if (!/^[1-9]\d{5}$/.test(pin)) throw new ApiError('Enter a valid 6-digit pincode.', 400);
      const kg = Number(weightKg || 0);
      if (pin.startsWith('9')) return { pin, weightKg: kg, items: [], missingWeight: [], found: false, zonesConfigured: 4 };
      const perKgPaise = 4000;
      const weightPaise = Math.round(kg * perKgPaise);
      return {
        pin, weightKg: kg, items: [], missingWeight: [], found: true, zone: { name: 'Demo zone · South', type: 'regional' },
        deliveryDays: { min: 3, max: 5 }, basePaise: 9900, perKgPaise, weightPaise, totalPaise: 9900 + weightPaise,
      };
    },
  };
}
