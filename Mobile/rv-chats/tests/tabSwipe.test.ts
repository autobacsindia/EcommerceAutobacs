import { afterOpened, FLICK_SPEED, followFinger, pageOffset, settleOn } from '../src/lib/tabSwipe';

const W = 400;

describe('followFinger', () => {
  it('follows the finger 1:1: left brings the next page, right the previous', () => {
    expect(followFinger(1, 1, -100, W, 5)).toBeCloseTo(1.25);
    expect(followFinger(1, 1, 100, W, 5)).toBeCloseTo(0.75);
  });
  it('never goes past the first or the last tab', () => {
    expect(followFinger(0, 0, 300, W, 5)).toBe(0);
    expect(followFinger(4, 4, -300, W, 5)).toBe(4);
  });
  it('moves one tab at most in one swipe', () => {
    expect(followFinger(1, 1, -900, W, 5)).toBe(2);
    expect(followFinger(3, 3, 900, W, 5)).toBe(2);
  });
  it('carries on from where a moving page was caught', () => {
    expect(followFinger(1.6, 2, -40, W, 5)).toBeCloseTo(1.7);
  });
  it('stays put with one tab, or before the width is known', () => {
    expect(followFinger(0, 0, -200, W, 1)).toBe(0);
    expect(followFinger(2, 2, -200, 0, 5)).toBe(2);
  });
});

describe('settleOn', () => {
  it('a long enough drag changes tab, a short one goes back', () => {
    expect(settleOn(1.4, 1, 0, 5)).toBe(2);
    expect(settleOn(0.6, 1, 0, 5)).toBe(0);
    expect(settleOn(1.2, 1, 0, 5)).toBe(1);
  });
  it('a quick flick changes tab however short', () => {
    expect(settleOn(1.08, 1, -FLICK_SPEED, 5)).toBe(2);
    expect(settleOn(0.92, 1, FLICK_SPEED, 5)).toBe(0);
  });
  it('flicking back cancels, even after a long drag', () => {
    expect(settleOn(1.7, 1, FLICK_SPEED, 5)).toBe(1);
    expect(settleOn(0.3, 1, -FLICK_SPEED, 5)).toBe(1);
  });
  it('a flick at the ends, where nothing moved, stays', () => {
    expect(settleOn(0, 0, FLICK_SPEED * 3, 5)).toBe(0);
    expect(settleOn(4, 4, -FLICK_SPEED * 3, 5)).toBe(4);
  });
});

describe('pageOffset', () => {
  it('puts neighbours beside the open page and parks the rest just out of sight', () => {
    expect([0, 1, 2, 3, 4].map((p) => pageOffset(p, 1))).toEqual([-1, 0, 1, 1, 1]);
    expect(pageOffset(2, 1.25)).toBeCloseTo(0.75);
  });
});

describe('afterOpened', () => {
  it('late news of an earlier swipe leaves the newer ones waiting (fast swipes on a slow phone)', () => {
    expect(afterOpened([3, 2, 1], 3)).toEqual([2, 1]);
    expect(afterOpened([2, 1], 1)).toEqual([]);
  });
  it('quick swipes there and back that open as one leave nothing waiting, so the next tap still works', () => {
    expect(afterOpened([1, 0, 1], 1)).toEqual([]);
  });
  it('a tab no swipe asked for was tapped: go there', () => {
    expect(afterOpened([], 4)).toBeNull();
    expect(afterOpened([1], 4)).toBeNull();
  });
});
