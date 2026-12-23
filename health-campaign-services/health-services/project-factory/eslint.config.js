// Lints the integrated campaign code. The rest of the service predates the rules and is not listed here.
const tseslint = require("typescript-eslint");
const js = require("@eslint/js");

const sources = [
  "src/server/config/models/integratedCampaign.ts",
  "src/server/service/integratedCampaignService.ts",
  "src/server/utils/campaignMergeUtils.ts",
  "src/server/utils/integratedCampaignUtils.ts",
  "src/server/utils/interventionUtils.ts",
];
const tests = [
  "src/server/__tests__/campaignValidators.merge.test.ts",
  "src/server/__tests__/integratedCampaign*.test.ts",
  "src/server/__tests__/interventionUtils.test.ts",
];

module.exports = tseslint.config(
  { files: [...sources, ...tests], extends: [js.configs.recommended, ...tseslint.configs.strict] },
  {
    files: sources,
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      complexity: ["error", 15],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "max-lines-per-function": ["error", 45],
    },
  },
  { files: tests, rules: { "@typescript-eslint/no-explicit-any": "off", "@typescript-eslint/no-non-null-assertion": "off" } },
);
