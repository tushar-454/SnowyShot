import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
export default tseslint.config(
  {
    ignores: [
      "**/.wxt/**",
      "**/.output/**",
      ".husky/**",
      "test-results/**",
      "playwright-report/**",
      "**/dist/**",
      "**/dist-*/**",
      "apps/figma-plugin/artifacts/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
);
