// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require('fs') as { readFileSync(path: string, enc: string): string };
const screen = 'app/chat/[id].tsx'; // jest runs from the app folder

/**
 * The pinned strip and the message box sit side by side in the chat screen and both
 * restart when another chat opens. With the same key React warns and may drop or
 * double one of them, so every keyed part of that screen needs its own key.
 */
test('the parts of the chat screen that restart per chat have different keys', () => {
  const src = readFileSync(screen, 'utf8');
  const keyOf = (tag: string) => new RegExp(`<${tag}\\s+key=\\{([^\\n]*?)\\}(?=\\s)`).exec(src)?.[1];
  const keys = [keyOf('PinnedStrip'), keyOf('Composer')];
  expect(keys.every((k) => k?.includes('id'))).toBe(true);
  expect(new Set(keys).size).toBe(keys.length);
});
