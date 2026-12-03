/**
 * Pilot order #C969B00F: the public tracking page showed "Invalid Date" because
 * `estimatedDelivery` was unset. The API now sends a real date or null.
 */
import { jest } from '@jest/globals';

const orderQuery = { select: jest.fn(), populate: jest.fn(), lean: jest.fn() };
orderQuery.select.mockReturnValue(orderQuery);
orderQuery.populate.mockReturnValue(orderQuery);
const mockOrder = { findOne: jest.fn(() => orderQuery), findById: jest.fn(), aggregate: jest.fn() };
const returnsQuery = { select: jest.fn(), limit: jest.fn(), lean: jest.fn().mockResolvedValue([]) };
returnsQuery.select.mockReturnValue(returnsQuery);
returnsQuery.limit.mockReturnValue(returnsQuery);

jest.unstable_mockModule('../../../models/Order.js', () => ({ default: mockOrder }));
const mockReturns = { find: jest.fn(() => returnsQuery) };
jest.unstable_mockModule('../../../repositories/returnRequestRepository.js', () => ({ default: mockReturns }));

const { default: orderTrackingService, publicEstimatedDelivery } = await import('../../../services/orderTrackingService.js');

beforeEach(() => {
  // jest.config resetMocks wipes implementations before each test: set them again.
  mockOrder.findOne.mockImplementation(() => orderQuery);
  mockReturns.find.mockImplementation(() => returnsQuery);
  orderQuery.select.mockReturnValue(orderQuery);
  orderQuery.populate.mockReturnValue(orderQuery);
  returnsQuery.select.mockReturnValue(returnsQuery);
  returnsQuery.limit.mockReturnValue(returnsQuery);
  returnsQuery.lean.mockResolvedValue([]);
});

describe('publicEstimatedDelivery', () => {
  it('prefers the order-level date', () => {
    const d = new Date('2026-12-10T00:00:00Z');
    expect(publicEstimatedDelivery({ estimatedDelivery: d, shipments: [{ estimatedDelivery: new Date('2026-12-20') }] })).toEqual(d);
  });

  it('falls back to the latest parcel date', () => {
    expect(publicEstimatedDelivery({
      shipments: [{ estimatedDelivery: '2026-12-12' }, { estimatedDelivery: '2026-12-15' }, {}],
    })).toEqual(new Date('2026-12-15'));
  });

  it('is null — never undefined or an invalid date — when nothing is known', () => {
    expect(publicEstimatedDelivery({})).toBeNull();
    expect(publicEstimatedDelivery({ estimatedDelivery: 'not a date', shipments: [{ estimatedDelivery: '' }] })).toBeNull();
    expect(publicEstimatedDelivery(null)).toBeNull();
  });
});

describe('trackByNumber', () => {
  it('sends estimatedDelivery: null for an order with no date yet (the pilot order)', async () => {
    orderQuery.lean.mockResolvedValueOnce({
      _id: '64b000000000000000000001', trackingNumber: 'D1234567', carrier: { name: 'DTDC' },
      status: 'shipped', createdAt: new Date(), shippingAddress: { city: 'Bengaluru', state: 'Karnataka', postalCode: '560038' },
      trackingEvents: [], shipments: [], items: [],
    });
    const res = await orderTrackingService.trackByNumber('D1234567');
    expect(res.success).toBe(true);
    expect(res.estimatedDelivery).toBeNull();
    expect(res.events).toEqual([]);
  });
});
