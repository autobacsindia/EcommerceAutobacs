import { Suspense, act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { describeSwap, firstDifference, startSwapWatch } from './hydrationDiff';

const el = (html: string): Element => {
  const box = document.createElement('div');
  box.innerHTML = html;
  return box.firstElementChild!;
};

describe('firstDifference', () => {
  it('names the place, the child counts and the extra piece', () => {
    expect(firstDifference(
      el('<div class="sp-wrap"><nav class="flex gap-2 x"><a class="chip">All</a></nav></div>'),
      el('<div class="sp-wrap"><nav class="flex gap-2 x"><a class="chip">All</a><a class="hub">Audio</a></nav></div>'),
    )).toBe('div.sp-wrap>nav.flex.gap-2: 1 -> 2 children, first new a.hub');
  });

  it('names a tag that changed into another', () => {
    expect(firstDifference(el('<p><span class="a">1</span></p>'), el('<p><b class="b">1</b></p>'))).toBe('p>span.a -> b.b');
  });

  it('ignores scripts and styles, which React does not own', () => {
    expect(firstDifference(el('<div><script></script><p>x</p></div>'), el('<div><p>x</p><style></style></div>'))).toBe('');
  });
});

describe('describeSwap, with React really hydrating a page', () => {
  let root: Root | undefined;
  let container: HTMLElement;
  const seen: string[] = [];

  async function hydrate(serverHtml: string, page: React.ReactNode, beforeReact?: () => void) {
    container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = serverHtml;
    startSwapWatch();
    beforeReact?.();
    await act(async () => {
      root = hydrateRoot(container, page, { onRecoverableError: () => { seen.push(describeSwap()); } });
    });
  }

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    container.remove();
    seen.length = 0;
  });

  const Page = ({ chips }: { chips: number }) => (
    <Suspense fallback={null}>
      <div className="page">
        <nav className="chips">{Array.from({ length: chips }, (_, i) => <a key={i} className="chip">secret-{i}</a>)}</nav>
      </div>
    </Suspense>
  );
  const server = '<!--$--><div class="page"><nav class="chips"><a class="chip">secret-0</a></nav></div><!--/$-->';

  it('reports what differed, without any page text', async () => {
    await hydrate(server, <Page chips={2} />);
    expect(seen).toEqual(['div.page>nav.chips: 1 -> 2 children, first new a.chip']);
    expect(seen.join()).not.toContain('secret');
  });

  it('is not fooled by the loading skeleton Next swapped out earlier', async () => {
    await hydrate(server, <Page chips={2} />, () => {
      const content = container.querySelector('.page')!;
      const skeleton = document.createElement('section');
      content.replaceWith(skeleton);
      skeleton.replaceWith(content);
    });
    expect(seen).toEqual(['div.page>nav.chips: 1 -> 2 children, first new a.chip']);
  });

  it("says 'same' when only text differed", async () => {
    await hydrate(server.replace('secret-0', 'other'), <Page chips={1} />);
    expect(seen).toEqual(['same']);
  });

  it('a page that matches reports nothing', async () => {
    await hydrate(server.replace('secret-0', 'secret-<!-- -->0'), <Page chips={1} />);
    expect(seen).toEqual([]);
    expect(describeSwap()).toBe('');
  });
});
