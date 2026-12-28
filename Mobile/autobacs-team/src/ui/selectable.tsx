/**
 * <Text> and <Pressable> for the whole app. Import them from here, never from
 * 'react-native' (lint enforces it).
 *
 * React Native's own <Text> cannot be selected, so nobody could copy an order
 * number, a phone number or a description. This one can: hold it and Android
 * shows its usual Copy / Select all / Share menu. Text inside something you
 * tap stays as it was, so buttons, rows and long-press menus keep working.
 * The rule is in selectRule.ts.
 */
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
// eslint-disable-next-line no-restricted-imports -- the one place that wraps them
import { Pressable as NativePressable, Text as NativeText } from 'react-native';
import { canSelect, isTapArea } from './selectRule';

const InsideTap = createContext(false);

export function Text({ selectable, ...rest }: ComponentProps<typeof NativeText>) {
  const insideTap = useContext(InsideTap);
  const hasOwnPress = !!(rest.onPress || rest.onLongPress);
  return <NativeText {...rest} selectable={canSelect({ asked: selectable, insideTap, hasOwnPress, numberOfLines: rest.numberOfLines })} />;
}

/** Marks its contents as part of something you tap. For animated pressables, which cannot use <Pressable> below. */
export function TapArea({ active, children }: { active: boolean; children: ReactNode }) {
  const outer = useContext(InsideTap);
  return <InsideTap.Provider value={outer || active}>{children}</InsideTap.Provider>;
}

export function Pressable({ children, ...rest }: ComponentProps<typeof NativePressable>) {
  const active = isTapArea(rest);
  return (
    <NativePressable {...rest}>
      {typeof children === 'function'
        ? (state) => <TapArea active={active}>{children(state)}</TapArea>
        : <TapArea active={active}>{children}</TapArea>}
    </NativePressable>
  );
}
