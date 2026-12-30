/**
 * A failed job application is reported to the "Website errors" page with the STEP
 * that failed (and, for an upload, which file slot and the HTTP status) — never the
 * applicant's name, email or file name. Reporting is the only thing these tests
 * add; the applicant still sees the same error message.
 */
import { render, fireEvent, waitFor } from '@testing-library/react';
import CareersApplication, { type CareerPosting } from './CareersApplication';

const post = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));
const report = jest.fn();
jest.mock('@/lib/reportClientError', () => ({
  reportClientError: (r: unknown) => report(r),
  httpStatusOf: (e: { status?: number }) => (typeof e?.status === 'number' ? e.status : undefined),
}));

const posting: CareerPosting = {
  _id: 'id1', department: 'Marketing', title: 'Marketing Manager', slug: 'marketing-manager',
  tagline: 't', experience: 'e', intro: 'i', responsibilities: ['r'], requirements: ['q'], closer: 'c',
};

function setFile(container: HTMLElement, id: string, file: File) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  fireEvent.change(input);
}

function fillAndSubmit(container: HTMLElement, over: { email?: string; type?: string } = {}) {
  const role = container.querySelector<HTMLSelectElement>('#rv-role-select')!;
  role.value = role.options[1].value;
  fireEvent.change(role);
  fireEvent.click(container.querySelector('.rv-source-btn[data-value="LinkedIn"]')!);
  const set = (name: string, value: string) => {
    const el = container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    el.value = value;
  };
  set('fullName', 'Ravi Kumar');
  set('city', 'Kochi');
  set('email', over.email ?? 'ravi@example.com');
  set('whatYouBring', 'Things');
  setFile(container, 'q1-file', new File(['a'], 'Ravi answer one.mp4', { type: over.type ?? 'video/mp4' }));
  setFile(container, 'q2-file', new File(['b'], 'Ravi answer two.mp4', { type: over.type ?? 'video/mp4' }));
  setFile(container, 'resume-file', new File(['c'], 'Ravi CV.pdf', { type: over.type ?? 'application/pdf' }));
  fireEvent.submit(container.querySelector('#rv-appForm')!);
}

beforeAll(() => { Element.prototype.scrollIntoView = jest.fn(); window.scrollTo = jest.fn() as unknown as typeof window.scrollTo; });
beforeEach(() => { post.mockReset(); report.mockReset(); });

it('upload-signature failure is retried, then reported with its step and HTTP status', async () => {
  post.mockImplementation(async (url: string) => {
    if (url.endsWith('upload-signature')) throw Object.assign(new Error('Service unavailable'), { status: 503 });
    return {};
  });
  const { container } = render(<CareersApplication postings={[posting]} />);
  fillAndSubmit(container);
  await waitFor(() => expect(report).toHaveBeenCalledTimes(1), { timeout: 9000 });
  const [r] = report.mock.calls[0];
  expect(r).toMatchObject({ feature: 'careers', step: 'upload-signature', context: expect.objectContaining({ httpStatus: 503 }) });
  expect(JSON.stringify(r.context)).not.toMatch(/Ravi|example\.com/);
  // The applicant sees plain advice.
  expect(container.querySelector('#rv-errMsg')!.textContent).toMatch(/press Submit to try again/);
  expect(post.mock.calls.filter(([u]) => String(u).endsWith('upload-signature'))).toHaveLength(3);
}, 15000);

it('a failed file upload is reported with the slot, provider and status, not the file name', async () => {
  post.mockImplementation(async (url: string) => {
    if (url.endsWith('upload-signature')) {
      return {
        success: true, provider: 'r2', folder: 'f',
        uploads: ['videoOne', 'videoTwo', 'resume'].map((slot) => ({ slot, uploadUrl: `https://r2.test/${slot}`, key: `k/${slot}`, contentType: 'video/mp4' })),
      };
    }
    return {};
  });
  // Every PUT answers 403 except the resume.
  class FakeXHR {
    status = 0; upload = { onprogress: null }; onload: (() => void) | null = null; onerror: (() => void) | null = null;
    url = '';
    open(_m: string, url: string) { this.url = url; }
    setRequestHeader() {}
    send() { this.status = this.url.endsWith('videoOne') ? 403 : 200; setTimeout(() => this.onload?.(), 0); }
  }
  const orig = global.XMLHttpRequest;
  (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;
  try {
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    const [r] = report.mock.calls[0];
    expect(r).toMatchObject({
      feature: 'careers', step: 'file-upload',
      context: expect.objectContaining({ slot: 'videoOne', provider: 'r2', httpStatus: 403, mime: 'video/mp4', failedUploads: 1 }),
    });
    expect(JSON.stringify(r)).not.toMatch(/Ravi|answer one|CV\.pdf/);
    // The uploads that DID land are still handed back for cleanup.
    await waitFor(() => expect(post).toHaveBeenCalledWith('/careers/applications/cleanup', expect.anything()));
  } finally {
    global.XMLHttpRequest = orig;
  }
});

it('retry-safe: a timed-out submit and its retry send the SAME submissionId; a "duplicate" answer shows success and returns the extra uploads', async () => {
  let attempt = 0;
  post.mockImplementation(async (url: string) => {
    if (url.endsWith('upload-signature')) {
      attempt += 1;
      return {
        success: true, provider: 'r2', folder: 'f',
        uploads: ['videoOne', 'videoTwo', 'resume'].map((slot) => ({ slot, uploadUrl: `https://r2.test/a${attempt}/${slot}`, key: `a${attempt}/${slot}`, contentType: 'video/mp4' })),
      };
    }
    if (url === '/careers/applications') {
      if (attempt === 1) throw Object.assign(new Error('Request timeout exceeded after 30000ms.'), { name: 'TimeoutError' });
      return { success: true, duplicate: true };
    }
    return {};
  });
  class FakeXHR {
    status = 200; upload = { onprogress: null }; onload: (() => void) | null = null; onerror: (() => void) | null = null;
    open() {} setRequestHeader() {}
    send() { setTimeout(() => this.onload?.(), 0); }
  }
  const orig = global.XMLHttpRequest;
  (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;
  try {
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await waitFor(() => expect(report).toHaveBeenCalledWith(expect.objectContaining({ step: 'submit' })), { timeout: 9000 });
    fillAndSubmit(container);
    await waitFor(() => expect((container.querySelector('#rv-success') as HTMLElement).style.display).toBe('flex'));

    const submits = post.mock.calls.filter(([u]) => u === '/careers/applications').map(([, body]) => body as { submissionId: string });
    expect(submits).toHaveLength(4); // 3 tries, then the second press
    expect(submits[0].submissionId).toEqual(expect.any(String));
    expect(submits[0].submissionId.length).toBeGreaterThanOrEqual(16);
    expect(new Set(submits.map((x) => x.submissionId)).size).toBe(1);
    // The second attempt's uploads are attached to nothing → handed back.
    const cleanups = post.mock.calls.filter(([u]) => u === '/careers/applications/cleanup').map(([, b]) => (b as { publicIds: string[] }).publicIds);
    expect(cleanups.some((ids) => ids.length > 0 && ids.every((id) => id.startsWith('a2/')))).toBe(true);
  } finally {
    global.XMLHttpRequest = orig;
  }
}, 15000);

describe('dropped uploads retry on their own', () => {
  const orig = global.XMLHttpRequest;
  /** `answer(slot, nth try)` returns an HTTP status, or 0 for a dropped connection. */
  function fakeUploads(answer: (slot: string, n: number) => number) {
    const tries: Record<string, number> = {};
    class FakeXHR {
      status = 0; upload = { onprogress: null }; onload: (() => void) | null = null; onerror: (() => void) | null = null;
      url = '';
      open(_m: string, url: string) { this.url = url; }
      setRequestHeader() {}
      send() {
        const slot = this.url.split('/').pop()!;
        tries[slot] = (tries[slot] || 0) + 1;
        this.status = answer(slot, tries[slot]);
        setTimeout(() => (this.status ? this.onload?.() : this.onerror?.()), 0);
      }
    }
    (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;
    return tries;
  }
  beforeEach(() => {
    jest.useFakeTimers();
    post.mockImplementation(async (url: string) => (url.endsWith('upload-signature')
      ? {
        success: true, provider: 'r2', folder: 'f',
        uploads: ['videoOne', 'videoTwo', 'resume'].map((slot) => ({ slot, uploadUrl: `https://r2.test/${slot}`, key: `k/${slot}`, contentType: 'video/mp4' })),
      }
      : {}));
  });
  afterEach(() => { jest.useRealTimers(); global.XMLHttpRequest = orig; });
  const calls = (end: string) => post.mock.calls.filter(([u]) => String(u).endsWith(end)).length;

  it('a dropped connection then a 503 still ends in one saved application, re-sending only that file', async () => {
    const tries = fakeUploads((slot, n) => (slot !== 'videoOne' ? 200 : [0, 503, 200][n - 1]));
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(1000);
    expect(container.querySelector('#q1-status')!.textContent).toBe('Connection dropped. Trying again…');
    await jest.advanceTimersByTimeAsync(20000);
    expect(tries).toEqual({ videoOne: 3, videoTwo: 1, resume: 1 });
    expect(calls('upload-signature')).toBe(1);
    expect(calls('/careers/applications')).toBe(1);
    expect(report).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLElement>('#rv-success')!.style.display).toBe('flex');
  });

  it('gives up after four tries, says so, and lets the applicant press Submit again', async () => {
    const tries = fakeUploads((slot) => (slot === 'videoTwo' ? 0 : 200));
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(30000);
    expect(tries.videoTwo).toBe(4);
    expect(report).toHaveBeenCalledTimes(1);
    expect(calls('/careers/applications')).toBe(0);
    expect(container.querySelector('#rv-errMsg')!.textContent).toMatch(/connection dropped.*press Submit to try again/);
    expect(container.querySelector<HTMLButtonElement>('#rv-submitBtn')!.disabled).toBe(false);
  });

  it('a refused link (403) is not retried', async () => {
    const tries = fakeUploads((slot) => (slot === 'resume' ? 403 : 200));
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(30000);
    expect(tries.resume).toBe(1);
  });

  it('a save whose answer is lost is sent again with the same id, without re-uploading', async () => {
    const tries = fakeUploads(() => 200);
    const base = post.getMockImplementation()!;
    let n = 0;
    post.mockImplementation(async (url: string) => {
      if (url === '/careers/applications' && ++n === 1) throw new TypeError('Failed to fetch');
      return base(url);
    });
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(5000);
    const ids = post.mock.calls.filter(([u]) => u === '/careers/applications').map(([, b]) => (b as { submissionId: string }).submissionId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(tries).toEqual({ videoOne: 1, videoTwo: 1, resume: 1 });
    expect(report).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLElement>('#rv-success')!.style.display).toBe('flex');
  });

  it('a refused save (400) is shown at once in the server\'s words, not retried', async () => {
    fakeUploads(() => 200);
    const base = post.getMockImplementation()!;
    post.mockImplementation(async (url: string) => {
      if (url === '/careers/applications') throw Object.assign(new Error('Resume must be a PDF.'), { status: 400 });
      return base(url);
    });
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(20000);
    expect(calls('/careers/applications')).toBe(1);
    expect(container.querySelector('#rv-errMsg')!.textContent).toBe('Resume must be a PDF.');
  });

  it('a frozen upload is cancelled after a minute of silence and sent again', async () => {
    let sends = 0;
    const abort = jest.fn();
    class FakeXHR {
      status = 200; upload = { onprogress: null }; onload: (() => void) | null = null; onerror: (() => void) | null = null;
      open() {} setRequestHeader() {} abort() { abort(); }
      send() { if (++sends > 1) setTimeout(() => this.onload?.(), 0); }
    }
    (global as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container);
    await jest.advanceTimersByTimeAsync(59_000);
    expect(abort).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(calls('/careers/applications')).toBe(1);
  });

  it('a mistyped email is caught before anything uploads', async () => {
    const tries = fakeUploads(() => 200);
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container, { email: 'ravi@gmail' });
    await jest.advanceTimersByTimeAsync(100);
    expect(container.querySelector('#rv-errMsg')!.textContent).toBe('Please enter a valid email address.');
    expect(tries).toEqual({});
    expect(post).not.toHaveBeenCalled();
  });

  it('a real PDF or video that the phone labels generically is still accepted', async () => {
    fakeUploads(() => 200);
    const { container } = render(<CareersApplication postings={[posting]} />);
    fillAndSubmit(container, { type: 'application/octet-stream' });
    await jest.advanceTimersByTimeAsync(1000);
    const body = post.mock.calls.find(([u]) => String(u).endsWith('upload-signature'))![1] as { files: { contentType: string }[] };
    expect(body.files.map((f) => f.contentType)).toEqual(['video/mp4', 'video/mp4', 'application/pdf']);
    expect(calls('/careers/applications')).toBe(1);
  });

  it('a video over the limit is flagged as soon as it is chosen', () => {
    const { container } = render(<CareersApplication postings={[posting]} />);
    const big = new File(['a'], 'big.mp4', { type: 'video/mp4' });
    Object.defineProperty(big, 'size', { value: 45 * 1024 * 1024 });
    setFile(container, 'q1-file', big);
    expect(container.querySelector('#q1-status')!.textContent).toBe('Too big (45.0 MB). Limit: 30 MB');
  });
});
