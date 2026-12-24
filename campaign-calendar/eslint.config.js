import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["data/", "node_modules/"] },
  js.configs.recommended,
  { languageOptions: { globals: globals.node } },
  { files: ["public/**/*.js"], languageOptions: { globals: globals.browser } },
  {
    rules: {
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-var": "error",
      // `({ email, ...rest }) => rest` names a field in order to leave it out
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
];
