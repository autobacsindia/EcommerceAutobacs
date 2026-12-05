/**
 * A project's Updates (words, photos, videos) and the file picking shared with
 * task comments. The server checks every file and every limit
 * (Back-end tests/staffProjectUpdates.test.js); these pin what the screen
 * shows, refuses early, and sends.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ProjectUpdates, { filtersQuery } from './ProjectUpdates';
import { MediaFiles, pickFiles } from './media';
import { NO_UPDATE_FILTERS, type Project, type ProjectUpdate, type TaskFile } from './types';

const get = jest.fn();
const post = jest.fn();
const del = jest.fn();
const patch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: (...a: unknown[]) => del(...a),
    put: jest.fn(), patch: (...a: unknown[]) => patch(...a),
  },
}));
const submitMultipart = jest.fn();
jest.mock('@/lib/multipartResponse', () => ({
  submitMultipart: (...a: unknown[]) => submitMultipart(...a),
  parseApiResponse: async (res: { json: () => unknown }) => res.json(),
}));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn(), dismiss: jest.fn() } }));
// The rich-text box is a plain textarea here: what matters is what is sent.
jest.mock('@/components/ui/RichTextBox', () => ({
  __esModule: true,
  default: ({ value, onChange, ariaLabel, maxLength }: { value: string; onChange: (v: string) => void; ariaLabel: string; maxLength?: number }) => (
    <textarea aria-label={ariaLabel} value={value} data-max={maxLength} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const MB = 1024 * 1024;
const fileOf = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const PROJECT = { id: 'p1', name: 'Hilux', archivedAt: null } as unknown as Project;
const URL = (n: string) => `/api/v1/staff/tasks/projects/p1/files/1700000000000-abcdef12-${n}`;
const update = (over: Partial<ProjectUpdate> = {}): ProjectUpdate => ({
  id: 'u1', by: 'Ravi', byId: 'r1', mine: true, at: '2026-11-20T05:00:00Z', deleted: false,
  text: '<p>Bumper fitted</p>', files: [], canDelete: true, ...over,
});

/** The browser's PUTs to storage: recorded, and answered 200 (or `putStatus`). */
let puts: { url: string; type: string | null; size: number }[] = [];
let putStatus = 200;
class FakeXHR {
  status = 0; upload: { onprogress?: (e: unknown) => void } = {}; onload?: () => void; onerror?: () => void;
  private url = ''; private type: string | null = null;
  open(_m: string, url: string) { this.url = url; }
  setRequestHeader(k: string, v: string) { if (k === 'Content-Type') this.type = v; }
  send(body: File) {
    puts.push({ url: this.url, type: this.type, size: body.size });
    this.upload.onprogress?.({ lengthComputable: true, loaded: body.size, total: body.size });
    this.status = putStatus;
    setTimeout(() => this.onload?.(), 0);
  }
}
const realXHR = global.XMLHttpRequest;
afterAll(() => { global.XMLHttpRequest = realXHR; });

beforeEach(() => {
  get.mockReset(); post.mockReset(); del.mockReset(); patch.mockReset(); submitMultipart.mockReset();
  puts = []; putStatus = 200;
  global.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});
/** Answers GET for the list (any filters) and the authors. */
const serve = (updates: ProjectUpdate[], authors: unknown[] = []) => get.mockImplementation(async (url: string) => (
  url.endsWith('/authors') ? { authors } : { updates, nextCursor: null, nextBefore: null }
));

describe('pickFiles', () => {
  it('takes photos and videos; refuses a video over 40 MB and other files over 10 MB, saying why', () => {
    const errors: string[] = [];
    const picked = pickFiles([
      fileOf('a.jpg', 'image/jpeg', 2 * MB),
      fileOf('clip.mp4', 'video/mp4', 30 * MB),
      fileOf('long.mov', 'video/quicktime', 41 * MB),
    ], 10, (m) => errors.push(m));
    expect(picked.map((f) => f.name)).toEqual(['a.jpg', 'clip.mp4']);
    expect(errors[0]).toMatch(/"long\.mov" is 41 MB — videos can be up to 40 MB/);

    const errs2: string[] = [];
    expect(pickFiles([fileOf('scan.pdf', 'application/pdf', 11 * MB)], 10, (m) => errs2.push(m))).toEqual([]);
    expect(errs2[0]).toMatch(/over 10 MB/);
  });

  it('refuses a type the server would refuse, and keeps one post under 40 MB together', () => {
    const errors: string[] = [];
    expect(pickFiles([fileOf('x.exe', 'application/x-msdownload', 10)], 10, (m) => errors.push(m))).toEqual([]);
    expect(errors[0]).toMatch(/can't be attached — photos, videos/);
    const errs2: string[] = [];
    const picked = pickFiles([fileOf('b.mp4', 'video/mp4', 20 * MB)], 10, (m) => errs2.push(m), 30 * MB);
    expect(picked).toEqual([]);
    expect(errs2[0]).toMatch(/up to 40 MB of files/);
  });
});

describe('MediaFiles', () => {
  it('shows a photo as a picture, a video as a player with a download link, other files as chips', () => {
    const files: TaskFile[] = [
      { url: URL('a.png'), name: 'a.png', mime: 'image/png', size: 100, kind: 'image' },
      { url: URL('clip.mp4'), name: 'clip.mp4', mime: 'video/mp4', size: 3 * MB, kind: 'video' },
      { url: URL('bill.pdf'), name: 'bill.pdf', mime: 'application/pdf', size: 100, kind: 'file' },
    ];
    const { container } = render(<MediaFiles files={files} />);
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('src', URL('a.png'));
    const video = container.querySelector('video')!;
    expect(video).toHaveAttribute('src', URL('clip.mp4'));
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('playsinline');
    expect(screen.getByRole('link', { name: /Download$/ })).toHaveAttribute('href', `${URL('clip.mp4')}?download=1`);
    expect(screen.getByRole('link', { name: 'bill.pdf' })).toBeInTheDocument();
  });

  it('a video that cannot play here says so and keeps the download link', () => {
    const { container } = render(<MediaFiles files={[{ url: URL('c.mov'), name: 'c.mov', mime: 'video/quicktime', size: 1, kind: 'video' }]} />);
    fireEvent.error(container.querySelector('video')!);
    expect(screen.getByText(/can’t play in this browser/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download/ })).toBeInTheDocument();
  });
});

describe('loading only what is on screen (optimization pass)', () => {
  // Each video's first frame costs an access check on our API plus a storage read.
  const videos = (count: number): TaskFile[] => Array.from({ length: count }, (_, i) => (
    { url: URL(`v${i}.mp4`), name: `v${i}.mp4`, mime: 'video/mp4', size: 1, kind: 'video' as const }
  ));
  const original = global.IntersectionObserver;
  afterEach(() => { global.IntersectionObserver = original; });

  it('20 videos below the screen fetch nothing; one scrolled near fetches only its own preview', () => {
    const observed: { el: Element; cb: IntersectionObserverCallback }[] = [];
    global.IntersectionObserver = class {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) { this.cb = cb; }
      observe(el: Element) { observed.push({ el, cb: this.cb }); }
      disconnect() {}
      unobserve() {}
      takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
    const { container } = render(<MediaFiles files={videos(20)} />);
    const players = Array.from(container.querySelectorAll('video'));
    // Before this pass every one was preload="metadata": 20 fetches on open.
    expect(players.filter((v) => v.getAttribute('preload') === 'metadata')).toHaveLength(0);
    const first = observed.find((o) => o.el === players[0])!;
    act(() => first.cb([{ isIntersecting: true, target: players[0] } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(players.map((v) => v.getAttribute('preload')).filter((p) => p === 'metadata')).toHaveLength(1);
    expect(players[0]).toHaveAttribute('preload', 'metadata');
  });

  it('photos load lazily', () => {
    render(<MediaFiles files={[{ url: URL('a.png'), name: 'a.png', mime: 'image/png', size: 1, kind: 'image' }]} />);
    expect(screen.getByRole('img', { name: 'a.png' })).toHaveAttribute('loading', 'lazy');
  });
});

describe('ProjectUpdates', () => {
  it('lists updates with their photos and videos; a deleted one shows only that it was deleted', async () => {
    serve([
      update({ files: [{ url: URL('v.mp4'), name: 'v.mp4', mime: 'video/mp4', size: 10, kind: 'video' }] }),
      update({ id: 'u0', deleted: true, text: '', canDelete: false }),
    ]);
    const { container } = wrap(<ProjectUpdates project={PROJECT} />);
    expect(await screen.findByText('Bumper fitted')).toBeInTheDocument();
    expect(container.querySelector('video')).toHaveAttribute('src', URL('v.mp4'));
    expect(screen.getByText('This update was deleted.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/tasks/projects/p1/updates');
  });

  it('posts words alone as JSON with a client id; the box has no small limit', async () => {
    serve([]);
    post.mockResolvedValue({ update: update() });
    wrap(<ProjectUpdates project={PROJECT} />);
    const box = await screen.findByLabelText('Project update');
    expect(box).toHaveAttribute('data-max', '20000');
    const long = 'w'.repeat(15000);
    fireEvent.change(box, { target: { value: long } });
    fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [path, body] = post.mock.calls[0];
    expect(path).toBe('/staff/tasks/projects/p1/updates');
    expect(body.text).toBe(long);
    expect(body.clientId).toEqual(expect.any(String));
  });

  it('two phone videos (2.3 MB + 3.2 MB) go straight to storage; the post carries only their keys', async () => {
    serve([]);
    post.mockImplementation(async (url: string, body: { files?: { name: string }[] }) => (url.endsWith('/uploads')
      ? { uploads: body.files!.map((f, i) => ({ key: `projects/p1/k${i}-${f.name}`, uploadUrl: `https://r2.test/put/k${i}`, contentType: 'video/mp4' })) }
      : { update: update() }));
    wrap(<ProjectUpdates project={PROJECT} />);
    const input = await screen.findByLabelText('Attach photos, videos or files to the update');
    expect(input.getAttribute('accept')).toMatch(/video\/mp4/);
    expect(input.getAttribute('accept')).toMatch(/video\/quicktime/);
    fireEvent.change(input, { target: { files: [
      fileOf('Left Headlight.mp4', 'video/mp4', Math.round(2.3 * MB)), fileOf('Right Headlight.mp4', 'video/mp4', Math.round(3.2 * MB)),
    ] } });
    expect(screen.getByText('Left Headlight.mp4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[0]).toEqual(['/staff/tasks/projects/p1/updates/uploads', { files: [
      { name: 'Left Headlight.mp4', type: 'video/mp4', size: Math.round(2.3 * MB) },
      { name: 'Right Headlight.mp4', type: 'video/mp4', size: Math.round(3.2 * MB) },
    ] }]);
    expect(puts).toEqual([
      { url: 'https://r2.test/put/k0', type: 'video/mp4', size: Math.round(2.3 * MB) },
      { url: 'https://r2.test/put/k1', type: 'video/mp4', size: Math.round(3.2 * MB) },
    ]);
    const [path, body] = post.mock.calls[1];
    expect(path).toBe('/staff/tasks/projects/p1/updates');
    expect(body.uploads).toEqual(['projects/p1/k0-Left Headlight.mp4', 'projects/p1/k1-Right Headlight.mp4']);
    // Never through the website's request body.
    expect(submitMultipart).not.toHaveBeenCalled();
  });

  it('a video over 25 MB is refused with a clear message and nothing is sent', async () => {
    serve([]);
    wrap(<ProjectUpdates project={PROJECT} />);
    const input = await screen.findByLabelText('Attach photos, videos or files to the update');
    fireEvent.change(input, { target: { files: [fileOf('walkround.mp4', 'video/mp4', 26 * MB)] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('"walkround.mp4" is 26 MB — videos can be up to 25 MB. Send a shorter clip.');
    expect(screen.queryByText('walkround.mp4')).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('a failed upload or a server refusal is shown; a retry reuses what already reached storage', async () => {
    serve([]);
    let calls = 0;
    post.mockImplementation(async (url: string) => {
      if (url.endsWith('/uploads')) return { uploads: [{ key: 'projects/p1/k0', uploadUrl: 'https://r2.test/put/k0', contentType: 'video/mp4' }] };
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('x'), { rawData: { message: 'Network hiccup' } });
      return { update: update() };
    });
    wrap(<ProjectUpdates project={PROJECT} />);
    fireEvent.change(await screen.findByLabelText('Attach photos, videos or files to the update'), { target: { files: [fileOf('clip.mp4', 'video/mp4', 5 * MB)] } });
    fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Network hiccup/);
    fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    await waitFor(() => expect(calls).toBe(2));
    // One upload, two tries at saving with the same keys and client id.
    expect(puts).toHaveLength(1);
    const saves = post.mock.calls.filter(([u]) => !String(u).endsWith('/uploads'));
    expect(saves[0][1]).toEqual(saves[1][1]);

    // Storage refused the bytes.
    putStatus = 500;
    post.mockClear();
    fireEvent.change(screen.getByLabelText('Attach photos, videos or files to the update'), { target: { files: [fileOf('b.mp4', 'video/mp4', 1 * MB)] } });
    fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    expect(await screen.findByText(/"b\.mp4" did not upload/)).toBeInTheDocument();
  });

  it('delete asks first, then calls the server; an archived project has no post box', async () => {
    serve([update()]);
    del.mockResolvedValue({});
    const { unmount } = wrap(<ProjectUpdates project={PROJECT} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete update' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/staff/tasks/projects/p1/updates/u1'));
    unmount();
    wrap(<ProjectUpdates project={{ ...PROJECT, archivedAt: '2026-11-01T00:00:00Z' } as Project} />);
    await screen.findByText('Bumper fitted');
    expect(screen.queryByLabelText('Project update')).not.toBeInTheDocument();
  });

  it('the poster edits words and files; the server is told the rev it started from; "edited" shows', async () => {
    const files = [
      { url: URL('a.png'), fileName: '1700000000000-abcdef12-a.png', name: 'a.png', mime: 'image/png', size: 1, kind: 'image' as const },
      { url: URL('b.png'), fileName: '1700000000000-abcdef12-b.png', name: 'b.png', mime: 'image/png', size: 1, kind: 'image' as const },
    ];
    serve([update({ files, rev: 2, canEdit: true, edited: true, editedBy: 'Ravi', editedAt: '2026-12-05T06:00:00Z' })]);
    patch.mockResolvedValue({ update: update() });
    wrap(<ProjectUpdates project={PROJECT} />);
    expect(await screen.findByText('(edited)')).toHaveAttribute('title', expect.stringMatching(/^Edited by Ravi on/));
    fireEvent.click(screen.getByRole('button', { name: 'Edit update' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit update' }), { target: { value: '<p>Return started</p>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove b.png' }));
    expect(screen.getByText(/removed for good when you save/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/projects/p1/updates/u1', {
      rev: 2, text: '<p>Return started</p>', keep: ['1700000000000-abcdef12-a.png'],
    }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit update' })).not.toBeInTheDocument());
  });

  it('someone who may not change an update sees no edit or delete; anyone can copy its words', async () => {
    serve([update({ mine: false, canEdit: false, canDelete: false, text: '<p>Bumper <strong>fitted</strong></p>' })]);
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    wrap(<ProjectUpdates project={PROJECT} />);
    await screen.findByText('fitted');
    expect(screen.queryByRole('button', { name: 'Edit update' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete update' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Bumper fitted'));
  });

  it('a stale edit shows the server’s words', async () => {
    serve([update({ canEdit: true, rev: 0 })]);
    patch.mockRejectedValue(Object.assign(new Error('x'), { rawData: { message: 'Someone changed this update just now. Reload to see it, then edit again.' } }));
    wrap(<ProjectUpdates project={PROJECT} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit update' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Someone changed this update just now/);
  });
});

describe('the update list toolbar', () => {
  it('builds the query from what is set, with the cursor', () => {
    expect(filtersQuery(NO_UPDATE_FILTERS)).toBe('');
    expect(filtersQuery({ q: ' hilux ', author: 'me', media: true, from: '2026-12-01', to: '2026-12-05', sort: 'oldest' }, 'c1'))
      .toBe('?q=hilux&author=me&media=1&from=2026-12-01&to=2026-12-05&sort=oldest&cursor=c1');
  });

  it('search, author, photos-only and order each ask the server; clear goes back to everything newest first', async () => {
    serve([update()], [{ id: 'r1', name: 'Ravi', count: 2, me: true }, { id: 'n1', name: 'Nevin', count: 1, me: false }]);
    wrap(<ProjectUpdates project={PROJECT} />);
    await screen.findByText('Bumper fitted');
    const lastList = () => get.mock.calls.map(([u]) => String(u)).filter((u) => !u.endsWith('/authors')).pop();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search updates' }), { target: { value: 'hilux' } });
    await waitFor(() => expect(lastList()).toBe('/staff/tasks/projects/p1/updates?q=hilux'));
    // The author list lists others by name ("Me" covers the viewer).
    const by = screen.getByLabelText('Posted by');
    expect(Array.from((by as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Anyone', 'Me', 'Nevin']);
    fireEvent.change(by, { target: { value: 'n1' } });
    await waitFor(() => expect(lastList()).toBe('/staff/tasks/projects/p1/updates?q=hilux&author=n1'));
    fireEvent.click(screen.getByLabelText(/Photos \/ videos only/));
    fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'oldest' } });
    await waitFor(() => expect(lastList()).toBe('/staff/tasks/projects/p1/updates?q=hilux&author=n1&media=1&sort=oldest'));
    fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
    await waitFor(() => expect(lastList()).toBe('/staff/tasks/projects/p1/updates'));
    expect(screen.getByRole('searchbox', { name: 'Search updates' })).toHaveValue('');
  });

  it('pages with the server’s cursor and says when nothing matches', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.endsWith('/authors')) return { authors: [] };
      if (url.includes('cursor=c1')) return { updates: [update({ id: 'u9', text: 'older one' })], nextCursor: null, nextBefore: null };
      if (url.includes('q=zzz')) return { updates: [], nextCursor: null, nextBefore: null };
      return { updates: [update()], nextCursor: 'c1', nextBefore: 'c1' };
    });
    wrap(<ProjectUpdates project={PROJECT} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show older updates' }));
    expect(await screen.findByText('older one')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/tasks/projects/p1/updates?cursor=c1');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search updates' }), { target: { value: 'zzz' } });
    expect(await screen.findByText(/No updates match/)).toBeInTheDocument();
  });
});
