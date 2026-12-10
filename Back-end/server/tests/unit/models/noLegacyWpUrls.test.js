/**
 * models/plugins/noLegacyWpUrls.js — nothing NEW may save a WordPress
 * /wp-content/ URL (the apex now answers 410 for those), but a document that
 * still carries one from before the migration must stay editable.
 */
import mongoose from 'mongoose';

const { default: Brand } = await import('../../../models/Brand.js');
const { default: Article } = await import('../../../models/Article.js');

const WP = 'https://autobacsindia.com/wp-content/uploads/2024/04/logo.png';
const OK = 'https://img.autobacsindia.com/autobacs/brands/logo.png';
const uniq = () => Math.random().toString(36).slice(2, 10);

const newBrand = (logoUrl) => new Brand({ name: `B ${uniq()}`, slug: `b-${uniq()}`, logo: { url: logoUrl } });

describe('noLegacyWpUrls plugin', () => {
  test('refuses a new document with a legacy URL, with a 400 an admin can read', async () => {
    const err = await newBrand(WP).save().catch((e) => e);
    expect(err?.name).toBe('LegacyWpUrlError');
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/no longer load/);
  });

  test('a clean document saves', async () => {
    await expect(newBrand(OK).save()).resolves.toBeDefined();
  });

  test('a document that ALREADY held a legacy URL can still be edited', async () => {
    // Seed past the guard, as the pre-migration data was.
    const _id = new mongoose.Types.ObjectId();
    await Brand.collection.insertOne({ _id, name: `B ${uniq()}`, slug: `b-${uniq()}`, logo: { url: WP } });
    const doc = await Brand.findById(_id);
    doc.name = `Renamed ${uniq()}`;
    await expect(doc.save()).resolves.toBeDefined();
  });

  test('…but cannot gain a different one', async () => {
    const _id = new mongoose.Types.ObjectId();
    await Brand.collection.insertOne({ _id, name: `B ${uniq()}`, slug: `b-${uniq()}`, logo: { url: WP } });
    const doc = await Brand.findById(_id);
    doc.logo.url = WP.replace('logo', 'other');
    await expect(doc.save()).rejects.toThrow(/no longer load/);
  });

  test('query updates: refused when they introduce one, allowed when it was already there', async () => {
    const b = await newBrand(OK).save();
    await expect(Brand.updateOne({ _id: b._id }, { $set: { 'logo.url': WP } })).rejects.toThrow(/no longer load/);
    await expect(Brand.findByIdAndUpdate(b._id, { $set: { 'logo.url': OK.replace('logo', 'l2') } })).resolves.toBeDefined();

    const _id = new mongoose.Types.ObjectId();
    await Brand.collection.insertOne({ _id, name: `B ${uniq()}`, slug: `b-${uniq()}`, logo: { url: WP } });
    await expect(Brand.updateOne({ _id }, { $set: { logo: { url: WP }, name: 'x' } })).resolves.toBeDefined();
  });

  test('inline HTML in a blog post is covered, relative paths included', async () => {
    const a = new Article({ title: `T ${uniq()}`, slug: `t-${uniq()}`, content: '<p>x</p><img src="/wp-content/uploads/a.jpg">' });
    await expect(a.save()).rejects.toThrow(/no longer load/);
  });

  test('third-party WordPress images are not ours and are not blocked', async () => {
    await expect(newBrand('https://someblog.com/wp-content/uploads/x.png').save()).resolves.toBeDefined();
  });

  test('insertMany is guarded too', async () => {
    await expect(Brand.insertMany([{ name: `B ${uniq()}`, slug: `b-${uniq()}`, logo: { url: WP } }])).rejects.toThrow(/no longer load/);
  });
});
