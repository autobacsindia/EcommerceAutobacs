/** Shared by the calendar*.test.js files: signed-in people and a request shorthand. */
import bcrypt from 'bcryptjs';
import request from 'supertest';

export const CAL = '/api/v1/staff/calendar';
export const IST = 330 * 60_000;
export const dayFrom = (n) => new Date(Date.now() + IST + n * 86_400_000).toISOString().slice(0, 10);

/** A weekday (never Sunday) at least `n` days ahead: lead follow-ups only land in office hours. */
export function workDay(n = 3) {
  let d = n;
  while (new Date(`${dayFrom(d)}T00:00:00Z`).getUTCDay() === 0) d += 1;
  return dayFrom(d);
}

export function helpers(app, User) {
  let n = 0;
  const login = async (role, staff, name) => {
    n += 1;
    const email = `cal${n}@autobacs.test`;
    const password = 'SecurePass123!';
    const user = await User.create({
      name: name || `Person ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 4), role,
      ...(staff && { staff: { active: true, isHead: false, ...staff } }),
    });
    const res = await request(app).post('/api/v1/auth/login').send({ email, password });
    const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
    return { token, user, id: String(user._id) };
  };
  const call = (who, method, path, body) => {
    const r = request(app)[method](path.startsWith('/api') ? path : `${CAL}${path}`);
    if (who) r.set({ Authorization: `Bearer ${who.token}` });
    return body === undefined ? r : r.send(body);
  };
  return {
    call,
    seller: (name) => login('staff', { team: 'sales', subRole: 'lead' }, name),
    head: (name) => login('staff', { team: 'sales', isHead: true }, name),
    marketer: (name) => login('staff', { team: 'marketing' }, name),
    member: (team, name) => login('staff', { team }, name),
    admin: (name) => login('admin', null, name),
    customer: () => login('customer', null),
    feed: (who, qs = `?from=${dayFrom(-10)}&to=${dayFrom(25)}`) => call(who, 'get', `/${qs}`),
    make: (who, over = {}) => call(who, 'post', '/events', { title: 'Visit Kochi centre', category: 'meeting', day: dayFrom(2), startTime: '15:30', ...over }),
  };
}
