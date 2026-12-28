// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    // src/ui/selectable.tsx: its <Text> can be held and copied, React Native's cannot.
    files: ["app/**/*.tsx", "src/**/*.tsx"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "react-native", importNames: ["Text", "Pressable"], message: "Import Text and Pressable from src/ui/selectable, so people can copy text." }],
      }],
    },
  }
]);
