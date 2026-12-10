/**
 * Product.vehicleFitYears (model years per fitted vehicle) through the real
 * product save route and the vehicle unmap/delete paths. Harness copied from
 * productShippingClass.test.js.
 */

import { jest } from '@jest/globals';
import crypto from 'crypto';
import * as dbHandler from './db-handler.js';

// Deterministic IP/UA so the admin context-binding middleware (authMiddleware
// `admin`) has stable hashes to match. These must be sent on every admin
// request AND stored on the seeded admin user (see getAdminToken / asAdmin).
const ADMIN_IP = '198.51.100.23';
const ADMIN_UA = 'jest-admin/1.0';
const ADMIN_IP_HASH = crypto.createHash('sha256').update(ADMIN_IP).digest('hex');
const ADMIN_UA_HASH = crypto.createHash('sha256').update(ADMIN_UA).digest('hex');

/** Attach admin Bearer token + the IP/UA headers the context check expects. */
function asAdmin(req, token) {
  return req
    .set('Authorization', `Bearer ${token}`)
    .set('cf-connecting-ip', ADMIN_IP)
    .set('User-Agent', ADMIN_UA);
}

// Suppress console.error during tests - we expect errors in negative test cases
// This prevents "Simulated failure" logs from being treated as test failures
const originalConsoleError = console.error;
beforeAll(() => {
  // Mock console.error to suppress expected error logs during tests
  // Only suppress in this specific test file where we intentionally trigger errors
  console.error = jest.fn();
});

afterAll(() => {
  // Restore original console.error after tests complete
  console.error = originalConsoleError;
});

// ── Cloudinary mock (must happen before app/controller import) ────────────────

const mockUploadMany   = jest.fn();
const mockDeleteMany   = jest.fn();
const mockUploadSingle = jest.fn();
const mockDeleteSingle = jest.fn();
const mockUploadRaw    = jest.fn();

// Mock the WHOLE module — every export the app imports must be listed, else the
// import fails at link time. orderController (loaded via app.js) imports
// uploadRawToCloudinary + deleteFromCloudinary for the shipping-slip feature.
jest.unstable_mockModule('../utils/cloudinaryHelpers.js', () => ({
  uploadToCloudinary:       (...args) => mockUploadSingle(...args),
  uploadRawToCloudinary:    (...args) => mockUploadRaw(...args),
  uploadVideoToCloudinary:    (...args) => mockUploadRaw(...args),
  uploadManyToCloudinary:   (...args) => mockUploadMany(...args),
  deleteFromCloudinary:     (...args) => mockDeleteSingle(...args),
  deleteManyFromCloudinary: (...args) => mockDeleteMany(...args),
  buildOptimizedUrl:        (publicId) => `https://mock.cloudinary/${publicId}`,
  // Imported by routes/uploads.js (mounted in app.js) for direct-to-Cloudinary uploads.
  generateUploadSignature:  ({ folder = 'general' } = {}) => ({
    cloudName: 'test-cloud', apiKey: 'test-key', timestamp: 1700000000, folder, allowedFormats: 'jpg,jpeg,png,webp', signature: 'test-sig',
  }),
}));

// ── Dynamic imports AFTER mock registration ───────────────────────────────────

// eslint-disable-next-line import/first
const { app }    = await import('../app.js');
const request    = (await import('supertest')).default;
const Product    = (await import('../models/Product.js')).default;

// ── Lifecycle ─────────────────────────────────────────────────────────────────

beforeAll(async () => {
  await dbHandler.connect();
}, 120000);

afterAll(async () => {
  await dbHandler.closeDatabase();
});

afterEach(async () => {
  jest.clearAllMocks();
  await dbHandler.clearDatabase();
});

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Seed a real product with known images */
async function seedProduct(overrides = {}) {
  return Product.create({
    name:        'Test Product',
    description: 'A test product description',
    price:       999,
    stock:       'in',
    slug:        `test-product-${Date.now()}`,
    isActive:    true,
    images: [
      { url: 'https://cdn/old1.jpg', public_id: 'autobacs/old1', alt: 'old1', isPrimary: true  },
      { url: 'https://cdn/old2.jpg', public_id: 'autobacs/old2', alt: 'old2', isPrimary: false },
    ],
    ...overrides,
  });
}

/** Create a minimal admin JWT for protected routes */
async function getAdminToken() {
  const email    = `admin_${Date.now()}@test.com`;
  const password = 'AdminPass123!';

  const User    = (await import('../models/User.js')).default;
  const bcrypt  = (await import('bcryptjs')).default;
  const jwt     = (await import('jsonwebtoken')).default;

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await User.create({
    name: 'Admin Test',
    email,
    passwordHash,
    role: 'admin',
    isVerified: true,
    // The admin middleware binds each request to the IP/UA captured at login.
    // These tests sign tokens directly (no login), so seed the hashes to match
    // the ADMIN_IP/ADMIN_UA sent by asAdmin().
    lastAdminIPHash: ADMIN_IP_HASH,
    lastAdminUAHash: ADMIN_UA_HASH,
  });

  return jwt.sign(
    { id: user._id, role: 'admin' },
    process.env.JWT_SECRET || 'test_jwt_secret_for_testing',
    { expiresIn: '1h' }
  );
}

const Vehicle = (await import('../models/Vehicle.js')).default;
const productRepository = (await import('../repositories/productRepository.js')).default;

const put = (id, token, body) => asAdmin(request(app).put(`/api/v1/products/${id}`), token).send(body);
const years = async (id) => {
  const p = await Product.findById(id).lean();
  return (p.vehicleFitYears || []).map((r) => ({ vehicle: String(r.vehicle), yearFrom: r.yearFrom, yearTo: r.yearTo }));
};

let token;
let fortuner;
let hilux;
beforeEach(async () => {
  mockUploadMany.mockResolvedValue([]);
  token = await getAdminToken();
  fortuner = await Vehicle.create({ make: 'Toyota', model: 'Fortuner', slug: `toyota-fortuner-${Date.now()}` });
  hilux = await Vehicle.create({ make: 'Toyota', model: 'Hilux', slug: `toyota-hilux-${Date.now()}` });
});

describe('PUT /products/:id — vehicleFitYears', () => {
  test('a product without years has none (the field stays absent)', async () => {
    const p = await seedProduct({ compatibleVehicles: [fortuner._id] });
    const raw = await Product.findById(p._id).lean();
    expect(raw.vehicleFitYears).toBeUndefined();
  });

  test('saves years sent as the editor sends them (JSON string in multipart)', async () => {
    const p = await seedProduct({ compatibleVehicles: [fortuner._id, hilux._id] });
    const res = await put(p._id, token, {
      compatibleVehicles: JSON.stringify([String(fortuner._id), String(hilux._id)]),
      vehicleFitYears: JSON.stringify([
        { vehicle: String(fortuner._id), yearFrom: '2016', yearTo: '' },
        { vehicle: String(hilux._id), yearFrom: '2016', yearTo: '2023' },
      ]),
    });
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([
      { vehicle: String(fortuner._id), yearFrom: 2016, yearTo: null },
      { vehicle: String(hilux._id), yearFrom: 2016, yearTo: 2023 },
    ]);
  });

  test('a bad range is a 400 with a plain message and nothing changes', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id],
      vehicleFitYears: [{ vehicle: fortuner._id, yearFrom: 2016, yearTo: null }],
    });
    const res = await put(p._id, token, {
      vehicleFitYears: JSON.stringify([{ vehicle: String(fortuner._id), yearFrom: 2020, yearTo: 2016 }]),
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/cannot be before/);
    expect(await years(p._id)).toEqual([{ vehicle: String(fortuner._id), yearFrom: 2016, yearTo: null }]);
  });

  test('unticking a vehicle drops its years even when the client does not resend them', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id, hilux._id],
      vehicleFitYears: [
        { vehicle: fortuner._id, yearFrom: 2016, yearTo: null },
        { vehicle: hilux._id, yearFrom: 2016, yearTo: 2023 },
      ],
    });
    const res = await put(p._id, token, { compatibleVehicles: JSON.stringify([String(hilux._id)]) });
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([{ vehicle: String(hilux._id), yearFrom: 2016, yearTo: 2023 }]);
  });

  test('years for a vehicle the product does not fit are ignored', async () => {
    const p = await seedProduct({ compatibleVehicles: [fortuner._id] });
    const res = await put(p._id, token, {
      vehicleFitYears: JSON.stringify([{ vehicle: String(hilux._id), yearFrom: 2016 }]),
    });
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([]);
  });

  test('a save that touches neither field leaves the years alone', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id],
      vehicleFitYears: [{ vehicle: fortuner._id, yearFrom: 2009, yearTo: 2012 }],
    });
    const res = await put(p._id, token, { name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([{ vehicle: String(fortuner._id), yearFrom: 2009, yearTo: 2012 }]);
  });

  test('clearing every year saves an empty list', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id],
      vehicleFitYears: [{ vehicle: fortuner._id, yearFrom: 2009, yearTo: 2012 }],
    });
    const res = await put(p._id, token, { vehicleFitYears: JSON.stringify([]) });
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([]);
  });
});

describe('removing a vehicle removes its years', () => {
  test('DELETE /vehicles/:id/products/:productId (unmap)', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id, hilux._id],
      vehicleFitYears: [
        { vehicle: fortuner._id, yearFrom: 2016, yearTo: null },
        { vehicle: hilux._id, yearFrom: 2016, yearTo: 2023 },
      ],
    });
    const res = await asAdmin(request(app).delete(`/api/v1/vehicles/${fortuner._id}/products/${p._id}`), token);
    expect(res.status).toBe(200);
    expect(await years(p._id)).toEqual([{ vehicle: String(hilux._id), yearFrom: 2016, yearTo: 2023 }]);
  });

  test('productRepository.pullCompatibleVehicle (vehicle delete)', async () => {
    const p = await seedProduct({
      compatibleVehicles: [fortuner._id, hilux._id],
      vehicleFitYears: [{ vehicle: fortuner._id, yearFrom: 2016, yearTo: null }],
    });
    await productRepository.pullCompatibleVehicle(fortuner._id);
    const raw = await Product.findById(p._id).lean();
    expect(raw.compatibleVehicles.map(String)).toEqual([String(hilux._id)]);
    expect(raw.vehicleFitYears).toEqual([]);
  });
});
