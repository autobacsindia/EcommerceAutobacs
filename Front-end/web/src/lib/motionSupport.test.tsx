import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';
import Reveal from '@/components/ui/Reveal';
import { canPlayAnimations, skipAnimationsIfUnsupported } from './motionSupport';

// A browser with element.animate but no KeyframeEffect, as reported on the live site
// (Website errors, 16–28 Dec 2026). jsdom has neither, so `animate` is added here.
type Win = Window & typeof globalThis;
type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;
const proto = Element.prototype as unknown as { animate?: unknown };
const realObserver = window.IntersectionObserver;
let observers: { cb: Callback; el?: Element }[] = [];

beforeEach(() => {
  observers = [];
  MotionGlobalConfig.skipAnimations = false;
  proto.animate = jest.fn(() => ({ cancel: jest.fn(), finished: Promise.resolve() }));
  window.IntersectionObserver = class {
    private entry: { cb: Callback; el?: Element };
    constructor(cb: Callback) { this.entry = { cb }; observers.push(this.entry); }
    observe(el: Element) { this.entry.el = el; }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
});
afterEach(() => {
  delete proto.animate;
  window.IntersectionObserver = realObserver;
  MotionGlobalConfig.skipAnimations = false;
});

test('without KeyframeEffect, content that fades in is shown at once and nothing throws', async () => {
  const errors: string[] = [];
  const onError = (e: ErrorEvent) => { errors.push(e.message); e.preventDefault(); };
  window.addEventListener('error', onError);

  skipAnimationsIfUnsupported();
  render(<Reveal><p>Roof rack</p></Reveal>);
  expect(observers.some((o) => o.el)).toBe(true);
  await act(async () => {
    observers.forEach(({ cb, el }) => cb([{ target: el, isIntersecting: true }]));
    await new Promise((r) => setTimeout(r, 200));
  });

  window.removeEventListener('error', onError);
  expect(errors).toEqual([]);
  expect(screen.getByText('Roof rack').parentElement).toHaveStyle({ opacity: '1' });
});

test('a browser that supports animations keeps them; one with only half does not', () => {
  const full = { KeyframeEffect: class {}, Animation: class {} } as unknown as Win;
  skipAnimationsIfUnsupported(full);
  expect(MotionGlobalConfig.skipAnimations).toBe(false);

  expect(canPlayAnimations(full)).toBe(true);
  expect(canPlayAnimations({ Animation: class {} } as unknown as Win)).toBe(false);
  expect(canPlayAnimations({ KeyframeEffect: class {} } as unknown as Win)).toBe(false);
});

test('every page gets it: the error reporter in the layout loads it', () => {
  jest.isolateModules(() => {
    require('@/components/layout/ClientErrorReporter');
    expect(require('framer-motion').MotionGlobalConfig.skipAnimations).toBe(true);
  });
});
