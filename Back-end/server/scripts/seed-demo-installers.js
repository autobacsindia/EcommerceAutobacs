/**
 * DEV ONLY — fill the Installer Finder with obviously fake sample installers so
 * the map, filters and detail pages can be seen before the real list exists.
 *
 * Every row is marked isDemo: true, named "Demo installer — <city>", uses an
 * example.com email and a 90000 000xx phone. Production refuses to run this, and
 * the public list hides isDemo rows in production anyway.
 *
 * Usage (from Back-end/server, against the DEV database in .env):
 *   npm run seed-demo-installers               # dry run: prints what it would add
 *   npm run seed-demo-installers -- --apply    # add (skips slugs already there)
 *   npm run seed-demo-installers -- --remove   # delete every isDemo installer
 *
 * Rollback: --remove (deletes only isDemo rows).
 */
import mongoose from 'mongoose';
import Installer from '../models/Installer.js';
import { slugify } from '../utils/installerSlug.js';

const APPLY = process.argv.includes('--apply');
const REMOVE = process.argv.includes('--remove');

// [city, state, pincode, lat, lng] — city centres, rounded; no real business.
const CITIES = [
  ['Kochi', 'Kerala', '682016', 9.9816, 76.2999],
  ['Kochi', 'Kerala', '682024', 10.0261, 76.3086],
  ['Thiruvananthapuram', 'Kerala', '695001', 8.5241, 76.9366],
  ['Kozhikode', 'Kerala', '673001', 11.2588, 75.7804],
  ['Bengaluru', 'Karnataka', '560001', 12.9716, 77.5946],
  ['Mangaluru', 'Karnataka', '575001', 12.9141, 74.856],
  ['Chennai', 'Tamil Nadu', '600001', 13.0827, 80.2707],
  ['Coimbatore', 'Tamil Nadu', '641001', 11.0168, 76.9558],
  ['Hyderabad', 'Telangana', '500001', 17.385, 78.4867],
  ['Mumbai', 'Maharashtra', '400001', 19.076, 72.8777],
  ['Pune', 'Maharashtra', '411001', 18.5204, 73.8567],
  ['Ahmedabad', 'Gujarat', '380001', 23.0225, 72.5714],
  ['Jaipur', 'Rajasthan', '302001', 26.9124, 75.7873],
  ['New Delhi', 'Delhi', '110001', 28.6139, 77.209],
  ['Gurugram', 'Haryana', '122001', 28.4595, 77.0266],
  ['Chandigarh', 'Chandigarh', '160017', 30.7333, 76.7794],
  ['Lucknow', 'Uttar Pradesh', '226001', 26.8467, 80.9462],
  ['Kolkata', 'West Bengal', '700001', 22.5726, 88.3639],
  ['Guwahati', 'Assam', '781001', 26.1445, 91.7362],
  ['Bhubaneswar', 'Odisha', '751001', 20.2961, 85.8245],
  ['Indore', 'Madhya Pradesh', '452001', 22.7196, 75.8577],
];

const SERVICES = ['Android screen fitting', 'Ambient lighting', 'Seat covers', 'Dash cam wiring', 'Body kit fitting', 'Roof rack fitting'];
const BRANDS = ['Autobacs', 'Roavion'];
const HOURS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day) => ({ day, opens: '09:30', closes: '19:00' }));

export function demoInstallers() {
  return CITIES.map(([city, state, pincode, lat, lng], i) => {
    const name = `Demo installer — ${city}${CITIES.filter((c) => c[0] === city).length > 1 ? ` ${i + 1}` : ''}`;
    return {
      name,
      slug: slugify(`demo ${name}`),
      description: 'Sample data for development. Not a real business.',
      address: `${i + 1} Sample Street, ${city}`,
      city, state, pincode, lat, lng,
      phone: `+919000000${String(i + 1).padStart(3, '0')}`,
      whatsapp: `+919000000${String(i + 1).padStart(3, '0')}`,
      email: `demo-${slugify(city)}@example.com`,
      services: SERVICES.slice(0, 3 + (i % 3)),
      brands: BRANDS,
      openingHours: HOURS,
      hoursNote: 'Sunday closed',
      isActive: true,
      isDemo: true,
    };
  });
}

export function refuseInProduction() {
  const env = [process.env.NODE_ENV, process.env.RAILWAY_ENVIRONMENT_NAME].map((v) => String(v || '').toLowerCase());
  if (env.includes('production')) {
    throw new Error('Refusing to seed demo installers in production.');
  }
}

async function main() {
  refuseInProduction();
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI / MONGO_URI not set');
  await mongoose.connect(uri, { autoIndex: false });

  if (REMOVE) {
    const { deletedCount } = await Installer.deleteMany({ isDemo: true });
    console.log(`[seed-demo-installers] removed ${deletedCount} demo installer(s)`);
  } else {
    const rows = demoInstallers();
    const existing = new Set((await Installer.find({ slug: { $in: rows.map((r) => r.slug) } }).select('slug').lean()).map((r) => r.slug));
    const fresh = rows.filter((r) => !existing.has(r.slug));
    console.log(`[seed-demo-installers] ${APPLY ? 'APPLY' : 'DRY RUN (add --apply)'}: ${fresh.length} new, ${existing.size} already there`);
    if (APPLY && fresh.length) await Installer.insertMany(fresh);
  }
  await mongoose.disconnect();
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().then(() => process.exit(0)).catch(async (err) => {
    console.error('[seed-demo-installers] failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}
