/**
 * Draws a real screen in a test and presses its real buttons, so "wrong login", "the server
 * said no" and "pressed twice" are proven on the screen itself and not only on its rules.
 * Import this file before the screens: it stands in for the phone's keyboard code and the animated offline banner.
 */
import { act, createElement, type ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot, type TestInstance } from 'test-renderer';

jest.mock('react-native-keyboard-controller', () => jest.requireActual('react-native-keyboard-controller/jest'));
jest.mock('../../src/ui/OfflineBanner', () => ({ OfflineBanner: () => null }));

const METRICS = { frame: { x: 0, y: 0, width: 320, height: 640 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
/** Icons are letters of an icon font, so they are left out of the words. */
const wordsOf = (n: TestInstance | string): string => (typeof n === 'string' ? n.replace(/[\uE000-\uF8FF]|[\u{F0000}-\u{10FFFF}]/gu, '') : n.children.map((c) => wordsOf(c as TestInstance | string)).join(''));

/** Screens are taken down after each test, so nothing they started keeps the run open. */
const open: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of open.splice(0)) await close(); });

export async function render(Screen: ComponentType<object>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0, gcTime: Infinity } } });
  const root = createRoot();
  open.push(async () => { await act(async () => root.unmount()); qc.clear(); });
  const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => {
    root.render(createElement(SafeAreaProvider, { initialMetrics: METRICS }, createElement(QueryClientProvider, { client: qc }, createElement(Screen))));
  });
  await settle();
  const all = (match: (n: TestInstance) => boolean) => root.container.queryAll(match);
  const words = () => all((n) => n.type === 'Text').map(wordsOf).join('\n');
  /** What can be pressed (greyed-out does not count) under this exact label (a button's words, or its accessibility label). */
  const target = (label: string) => {
    const hit = all((n) => typeof n.props.onClick === 'function' && !(n.props.accessibilityState as { disabled?: boolean } | undefined)?.disabled && (n.props.accessibilityLabel === label || wordsOf(n) === label));
    if (!hit.length) throw new Error(`No "${label}" on screen:\n${words()}`);
    return hit[hit.length - 1];
  };
  const press = async (label: string, times = 1) => {
    const click = target(label).props.onClick as (e: object) => void;
    // Every tap lands before the screen has redrawn, like a fast double tap.
    await act(async () => { for (let i = 0; i < times; i += 1) click({ stopPropagation() {}, nativeEvent: {} }); });
    await settle();
  };
  /** The nth text box on the page. */
  const type = async (nth: number, text: string) => {
    const box = all((n) => n.type === 'TextInput')[nth];
    await act(async () => (box.props.onChangeText as (t: string) => void)(text));
  };
  return { words, press, type, target, settle, all };
}
