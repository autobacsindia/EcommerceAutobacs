// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    // Byte-for-byte copy of the website's orderMomentScenes.ts (a drift test in
    // src/orders/__tests__ enforces it), so it keeps the website's unused helper.
    files: ["src/orders/momentScenes.ts"],
    rules: { "@typescript-eslint/no-unused-vars": "off" },
  },
]);
