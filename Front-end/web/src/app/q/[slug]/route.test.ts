/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server';
import { GET, HEAD } from './route';

const call = (path: string, fn = GET) => {
  const req = new NextRequest(`https://shop.test${path}`, { headers: { 'user-agent': 'iPhone Safari', 'x-real-ip': '1.2.3.4' } });
  return fn(req, { params: Promise.resolve({ slug: new URL(req.url).pathname.split('/')[2] }) });
};
const answers = (body: object, ok = true) => { global.fetch = jest.fn().mockResolvedValue({ ok, json: async () => body }); };

describe('/q/<campaign>', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  it('goes where the campaign says, keeping the source, and is never cached', async () => {
    answers({ destination: '/gift/new-year' });
    const res = await call('/q/New-Year?s=instagram');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://shop.test/gift/new-year?s=instagram');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/qr-offers\/new-year\/go\?s=instagram$/);
    expect(init.headers.get('user-agent')).toBe('iPhone Safari');
  });

  it('never leaves our site', async () => {
    answers({ destination: '//evil.test/x' });
    expect((await call('/q/new-year')).headers.get('location')).toBe('https://shop.test/gift/new-year');
  });

  it('still opens the page when the backend is down', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('down'));
    expect((await call('/q/new-year?s=poster')).headers.get('location')).toBe('https://shop.test/gift/new-year?s=poster');
  });

  it('drops anything odd in the link', async () => {
    answers({ destination: '/gift/new-year' });
    expect((await call('/q/new-year?s=me@example.com')).headers.get('location')).toBe('https://shop.test/gift/new-year');
    expect((await call('/q/a')).headers.get('location')).toBe('https://shop.test/');
  });

  it('a link checker is not a visit', async () => {
    answers({});
    await call('/q/new-year', HEAD);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
