/**
 * Product questions & answers.
 *
 *   • only answered, public questions are shown — pending and rejected stay hidden;
 *   • the public list never carries the asker's email or account id;
 *   • a signed-in double submit queues ONE question;
 *   • public and admin lists are keyset pages (boundaries + equal timestamps);
 *   • asking needs a sign-in; only GTM and admins read the queue, answer or reject;
 *   • text is stored as typed (no tags, no HTML codes), the first name only is public.
 */
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Product } = await import('../models/Product.js');
const { default: ProductQuestion } = await import('../models/ProductQuestion.js');

const BASE = '/api/v1';

beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role = 'customer', staff) {
  n += 1;
  const email = `qa${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Asker ${n}`, email, phone: `90000003${String(n).padStart(2, '0')}`,
    passwordHash: await bcrypt.hash(password, 10), role, ...(staff ? { staff } : {}),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { token, user };
}
const auth = (token) => ({ Authorization: `Bearer ${token}` });

let p = 0;
const makeProduct = () => {
  p += 1;
  return Product.create({ name: `Seat cover ${p}`, description: 'x', price: 2999, stock: 'in', slug: `seat-${p}`, isActive: true });
};

const ask = (token, productId, question = 'Does this fit a 2022 Hyundai Creta?') =>
  request(app).post(`${BASE}/product-questions`).set(auth(token)).send({ productId: String(productId), question });
const publicList = (productId, q = '') => request(app).get(`${BASE}/product-questions/product/${productId}${q}`);

const seed = (productId, count, { status = 'answered', isPublic = true, at } = {}) =>
  ProductQuestion.collection.insertMany(Array.from({ length: count }, (_, i) => ({
    product: productId, userName: `Guest ${i}`, email: `guest${i}@mail.test`,
    question: `Question number ${i}?`, answer: status === 'answered' ? `Answer ${i}` : undefined,
    status, isPublic, createdAt: at || new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
  })));

describe('asking', () => {
  it('a signed-in customer asks; it is linked to them and held (not public)', async () => {
    const me = await login();
    const product = await makeProduct();
    const res = await ask(me.token, product._id);
    expect(res.status).toBe(201);
    const q = await ProductQuestion.findOne().lean();
    expect(q).toMatchObject({ status: 'pending', isPublic: false, userName: me.user.name });
    expect(String(q.user)).toBe(String(me.user._id));
    expect((await publicList(product._id)).body.data).toEqual([]);
  });

  it('a double submit queues one question', async () => {
    const me = await login();
    const product = await makeProduct();
    const a = await ask(me.token, product._id);
    const b = await ask(me.token, product._id);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(String(b.body.data._id)).toBe(String(a.body.data._id));
    expect(await ProductQuestion.countDocuments()).toBe(1);
  });

  it('a guest is asked to sign in, and the name and email come from the account', async () => {
    const product = await makeProduct();
    const guest = await request(app).post(`${BASE}/product-questions`)
      .send({ productId: String(product._id), question: 'Does this fit a Creta?', userName: 'G', email: 'g@mail.test' });
    // 403 when the CSRF check answers first; either way nothing is stored.
    expect([401, 403]).toContain(guest.status);
    expect(await ProductQuestion.countDocuments()).toBe(0);
    const me = await login();
    await request(app).post(`${BASE}/product-questions`).set(auth(me.token))
      .send({ productId: String(product._id), question: 'Does this fit a Creta?', userName: 'Fake', email: 'fake@mail.test' });
    expect(await ProductQuestion.find().lean()).toMatchObject([{ userName: me.user.name, email: me.user.email }]);
  });

  it('keeps & and < as typed, drops tags, and refuses a question that is only tags', async () => {
    const me = await login();
    const product = await makeProduct();
    const ok = await ask(me.token, product._id, '<b>Fits</b> Creta & Venue, < 5 mm gap?<script>alert(1)</script>');
    expect(ok.body.data.question).toBe('Fits Creta & Venue, < 5 mm gap?');
    const empty = await ask(me.token, product._id, '<b></b><i></i><u></u>');
    expect(empty.status).toBe(400);
  });

  it('404 for a product that does not exist', async () => {
    const me = await login();
    const res = await ask(me.token, '64b000000000000000000000');
    expect(res.status).toBe(404);
  });
});

describe('public list', () => {
  it('hides pending and rejected questions and never exposes email or account id', async () => {
    const product = await makeProduct();
    await seed(product._id, 2, { status: 'pending', isPublic: false });
    await seed(product._id, 1, { status: 'rejected', isPublic: false });
    await seed(product._id, 1);
    const res = await publicList(product._id);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).not.toHaveProperty('email');
    expect(res.body.data[0]).not.toHaveProperty('user');
    expect(res.body.data[0]).toMatchObject({ question: 'Question number 0?', answer: 'Answer 0', userName: 'Guest' });
    expect(res.body.nextCursor).toBeNull();
  });

  it('pages: exactly a page has no cursor; one more makes page two; equal timestamps never repeat', async () => {
    const product = await makeProduct();
    await seed(product._id, 5, { at: new Date('2026-03-03T00:00:00Z') });
    const exact = await publicList(product._id, '?limit=5');
    expect(exact.body.data).toHaveLength(5);
    expect(exact.body.nextCursor).toBeNull();

    await seed(product._id, 1, { at: new Date('2026-01-01T00:00:00Z') });
    const seen = [];
    let cursor = '';
    for (let guard = 0; guard < 10; guard += 1) {
      const res = await publicList(product._id, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...res.body.data.map((q) => q._id));
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
  });
});

describe('staff', () => {
  it('answering publishes; rejecting hides it again', async () => {
    const me = await login();
    const staff = await login('admin');
    const product = await makeProduct();
    const asked = await ask(me.token, product._id);
    const id = asked.body.data._id;

    const ans = await request(app).put(`${BASE}/product-questions/${id}/answer`).set(auth(staff.token))
      .send({ answer: 'Yes — it fits the 2022 Creta.' });
    expect(ans.status).toBe(200);
    expect((await publicList(product._id)).body.data).toHaveLength(1);

    const rej = await request(app).put(`${BASE}/product-questions/${id}/reject`).set(auth(staff.token));
    expect(rej.status).toBe(200);
    expect((await ProductQuestion.findById(id).lean())).toMatchObject({ status: 'rejected', isPublic: false });
  });

  it('GTM works the queue; another team cannot', async () => {
    const product = await makeProduct();
    await seed(product._id, 1, { status: 'pending', isPublic: false });
    const { _id: id } = await ProductQuestion.findOne().lean();
    const gtm = await login('staff', { team: 'sales', active: true });
    const ops = await login('staff', { team: 'operations', active: true });
    const queue = `${BASE}/product-questions/admin?status=pending`;
    expect((await request(app).get(queue).set(auth(ops.token))).status).toBe(403);
    expect((await request(app).put(`${BASE}/product-questions/${id}/answer`).set(auth(ops.token)).send({ answer: 'Yes' })).status).toBe(403);
    expect((await request(app).get(queue).set(auth(gtm.token))).body.data).toHaveLength(1);
    expect((await request(app).put(`${BASE}/product-questions/${id}/answer`).set(auth(gtm.token)).send({ answer: 'Yes, it does.' })).status).toBe(200);
    // Deleting for good stays with admins.
    expect((await request(app).delete(`${BASE}/product-questions/${id}`).set(auth(gtm.token))).status).toBe(403);
  });

  it('customers cannot answer or reject', async () => {
    const me = await login();
    const product = await makeProduct();
    const asked = await ask(me.token, product._id);
    const id = asked.body.data._id;
    const a = await request(app).put(`${BASE}/product-questions/${id}/answer`).set(auth(me.token)).send({ answer: 'Sure!' });
    const r = await request(app).put(`${BASE}/product-questions/${id}/reject`).set(auth(me.token));
    expect([401, 403]).toContain(a.status);
    expect([401, 403]).toContain(r.status);
    expect((await ProductQuestion.findById(id).lean()).status).toBe('pending');
  });

  it('admin list filters by status and walks keyset pages to the end', async () => {
    const staff = await login('admin');
    const product = await makeProduct();
    await seed(product._id, 3, { status: 'pending', isPublic: false });
    await seed(product._id, 2);
    const first = await request(app).get(`${BASE}/product-questions/admin?status=pending&limit=2`).set(auth(staff.token));
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(2);
    expect(first.body.data[0].product).toMatchObject({ name: product.name, slug: product.slug });
    const second = await request(app)
      .get(`${BASE}/product-questions/admin?status=pending&limit=2&cursor=${first.body.nextCursor}`).set(auth(staff.token));
    expect(second.body.data).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
  });
});
