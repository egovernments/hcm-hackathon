// Tests sit next to the code they test (src/**/*.test.js); shared fixtures and stubs live in tests/.
// Unit tests run against stubs for the DIGIT UI packages (tests/__mocks__), so they need no
// DIGIT backend, no window.Digit and no CSS. Bootstrapping (src/index.js) is left to `yarn build`.
module.exports = {
  testEnvironment: "jsdom",
  roots: ["<rootDir>/src", "<rootDir>/tests"],
  testMatch: ["<rootDir>/src/**/*.test.js"],
  // d3-geo and its dependencies ship as ES modules only.
  transform: { "\\.m?jsx?$": "babel-jest" },
  transformIgnorePatterns: ["/node_modules/(?!(d3-geo|d3-array|internmap)/)"],
  setupFilesAfterEnv: ["<rootDir>/tests/setup.js"],
  moduleNameMapper: {
    "^@egovernments/digit-ui-components$": "<rootDir>/tests/__mocks__/digitUiComponents.js",
    "^@egovernments/digit-ui-libraries$": "<rootDir>/tests/__mocks__/digitUiLibraries.js",
    "^react-i18next$": "<rootDir>/tests/__mocks__/reactI18next.js",
    "\\.css$": "<rootDir>/tests/__mocks__/style.js",
    "^@master-data/(.*)$": "<rootDir>/../master-data/$1",
  },
  coverageProvider: "v8",
  collectCoverageFrom: ["src/**/*.js", "!src/**/*.test.js", "!src/index.js"],
  coverageThreshold: { global: { statements: 85, branches: 75, functions: 85, lines: 85 } },
};
