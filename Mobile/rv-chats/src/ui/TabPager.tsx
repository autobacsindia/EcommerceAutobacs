/**
 * Swipe sideways to go to the next or previous bottom tab, like WhatsApp: the
 * two pages follow the finger, and letting go finishes the move or puts it back.
 *
 * Why not a pager package: they need native code, so a new APK. This uses only
 * what is already in the installed app, so it can go out over the air.
 *
 * How it fits expo-router's <Tabs> (app/(tabs)/_layout.tsx): the router still
 * owns the tabs, the bar, the badges and the back button. We only
 *   - keep every tab's page laid out (it normally hides all but one),
 *   - slide each page (`TabPage`) to where the finger says, on the UI thread
 *     so it stays smooth on slow phones,
 *   - ask the router for the new tab when the finger lifts.
 *
 * Up-and-down scrolling wins: the swipe starts only after a clear sideways
 * move. Anything that has its own sideways drag goes inside <OwnDrag>.
 */
import { createContext, useContext, useEffect, useMemo, useRef, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Keyboard, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useNativeGesture, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { ScreenContext } from 'react-native-screens';
import { scheduleOnRN } from 'react-native-worklets';
import { afterOpened, followFinger, pageOffset, settleOn } from '../lib/tabSwipe';
import { colors } from '../theme';

/** Touches that start this close to the side of the screen are left to Android's back gesture. */
const EDGE = 20;
const SETTLE = { duration: 220, easing: Easing.out(Easing.cubic) };

type Pager = { at: SharedValue<number>; width: number; names: string[]; pan: PanGesture };
const PagerContext = createContext<Pager | null>(null);

/** The router's own page holder hides every tab but the open one; this one leaves them laid out side by side. */
function KeepLaidOut({ style, children }: { style?: ComponentProps<typeof View>['style']; children?: ReactNode }) {
  return <View style={style}>{children}</View>;
}
const keepLaidOut = KeepLaidOut as unknown as ComponentProps<typeof ScreenContext.Provider>['value'];

/**
 * `names`: the tabs showing, in order. `index`: the open one. `onSwipe`: open
 * this tab (the pages have already started moving there).
 */
export function TabPager({ names, index, onSwipe, children }: { names: string[]; index: number; onSwipe: (name: string) => void; children: ReactElement }) {
  const { width } = useWindowDimensions();
  const count = names.length;
  const at = useSharedValue(index);
  const from = useSharedValue(index);
  // The page we rest on, or are on the way to.
  const base = useSharedValue(index);
  // Swipes the router has not caught up with yet: on a slow phone two can finish before the first tab opens.
  const waiting = useRef<number[]>([]);
  const shown = useRef(index);

  const swiped = (page: number) => {
    const name = names[page];
    if (!name) return;
    // Back to the tab still open (left and right again, quickly): nothing left to wait for.
    waiting.current = page === shown.current ? [] : [...waiting.current, page];
    onSwipe(name);
  };

  // A tab opened any other way (tapped, back button, a tab switched off) shows at once, as before.
  useEffect(() => {
    if (shown.current === index) return;
    shown.current = index;
    Keyboard.dismiss();
    const still = afterOpened(waiting.current, index);
    waiting.current = still ?? [];
    if (still) return;
    base.set(index);
    at.set(index);
  }, [index, at, base]);

  const pan = usePanGesture({
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    maxPointers: 1,
    hitSlop: { left: -EDGE, right: -EDGE },
    onActivate: () => {
      'worklet';
      cancelAnimation(at);
      from.set(at.value);
    },
    onUpdate: (e) => {
      'worklet';
      at.set(followFinger(from.value, base.value, e.translationX, width, count));
    },
    onDeactivate: (e) => {
      'worklet';
      // Cancelled (the phone took the touch, e.g. an incoming call): back to where it was.
      // Judged from where the finger lifted, not from the page: on a slow phone the page is a few frames behind it.
      const lifted = followFinger(from.value, base.value, e.translationX, width, count);
      const to = e.canceled ? base.value : settleOn(lifted, base.value, e.velocityX, count);
      at.set(withTiming(to, SETTLE));
      if (to !== base.value) {
        base.set(to);
        scheduleOnRN(swiped, to);
      }
    },
  });

  const pager = useMemo(() => ({ at, width, names, pan }), [at, width, names, pan]);
  return (
    <PagerContext.Provider value={pager}>
      <ScreenContext.Provider value={keepLaidOut}>
        <GestureDetector gesture={pan}>
          <View style={styles.fill}>{children}</View>
        </GestureDetector>
      </ScreenContext.Provider>
    </PagerContext.Provider>
  );
}

/** One tab's page: slides with the finger. */
export function TabPage({ name, children }: { name: string; children: ReactNode }) {
  const pager = useContext(PagerContext);
  if (!pager) throw new Error('TabPage needs a TabPager around it');
  const { at, width, names } = pager;
  const page = names.indexOf(name);
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: pageOffset(page, at.value) * width }] }), [page, width]);
  return <Animated.View style={[styles.fill, styles.page, slide]}>{children}</Animated.View>;
}

/** Around something with its own sideways drag (a row of filters, a text box): dragging it never changes tab. */
export function OwnDrag({ children }: { children: ReactElement }) {
  const pager = useContext(PagerContext);
  return pager ? <OwnDragIn pan={pager.pan}>{children}</OwnDragIn> : children;
}

function OwnDragIn({ pan, children }: { pan: PanGesture; children: ReactElement }) {
  const own = useNativeGesture({ block: pan });
  return <GestureDetector gesture={own}>{children}</GestureDetector>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { backgroundColor: colors.bg },
});
