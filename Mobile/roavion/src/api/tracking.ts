/** Track a parcel by its tracking number (public, privacy-limited; server: orderTrackingService.trackByNumber). */
import { api, ApiError } from './client';
import { toTrackResult, type TrackResult } from '../orders/trackRules';

export async function trackByNumber(trackingNumber: string, signal?: AbortSignal): Promise<TrackResult> {
  const res = await api.get<Record<string, unknown>>(`/orders/track/${encodeURIComponent(trackingNumber.trim())}`, signal);
  const result = toTrackResult(res);
  if (!result) throw new ApiError('Tracking number not found. Please check it and try again.', 404);
  return result;
}
