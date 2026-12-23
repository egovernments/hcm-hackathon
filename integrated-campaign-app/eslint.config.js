import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  { ignores: ["dist/", "node_modules/"] },
  js.configs.recommended,
  {
    files: ["src/**/*.{js,jsx}"],
    plugins: { react, "react-hooks": reactHooks },
    languageOptions: { globals: { ...globals.browser, __DEMO__: "readonly" }, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      "react/jsx-uses-vars": "error",
      "react/jsx-key": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  { files: ["mock/**", "test/**", "e2e/**", "*.config.js"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { rules: { eqeqeq: ["error", "always", { null: "ignore" }], "no-var": "error", "prefer-const": "error", complexity: ["error", 15] } },
  // Every condition in the markup counts as a branch, so screens get more room than logic
  { files: ["src/**/*.jsx"], rules: { complexity: ["error", 25] } },
];
