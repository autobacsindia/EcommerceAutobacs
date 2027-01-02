/**
 * Clears a retired field from staff logins (see COPY below). Nothing reads or writes it any more.
 *
 *   node scripts/remove-staff-password-copies.js            dry run: counts, writes nothing
 *   node scripts/remove-staff-password-copies.js --apply    clears it
 *
 * Run it only AFTER the code that stopped writing it is live. Nobody is signed out
 * and every password keeps working: `passwordHash` is never touched.
 * Undo: none, on purpose. If someone forgets a password, HR or an admin sets a new one.
 * Prints counts only. Safe to run twice.
 */
import mongoose from 'mongoose';

const apply = process.argv.includes('--apply');
const COPY = { staffPasswordView: { $exists: true } };

export async function removePasswordCopies(users, { apply: write = false } = {}) {
  const found = await users.countDocuments(COPY);
  if (!write || !found) return { found, erased: 0 };
  const { modifiedCount } = await users.updateMany(COPY, { $unset: { staffPasswordView: '' } });
  return { found, erased: modifiedCount };
}

async function main() {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error('Set MONGO_URI.');
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  const { found, erased } = await removePasswordCopies(mongoose.connection.collection('users'), { apply });
  console.log(`${apply ? 'APPLIED' : 'DRY RUN (nothing written)'}: ${found} stored password copies, ${erased} erased`);
}

if (process.argv[1]?.endsWith('remove-staff-password-copies.js')) {
  try { await main(); } catch (err) { console.error(err.message); process.exitCode = 1; } finally { await mongoose.disconnect(); }
}
