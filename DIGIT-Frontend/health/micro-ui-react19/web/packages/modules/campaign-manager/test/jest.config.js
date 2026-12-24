const path = require("path");

// Runs the module's own source (../src) with this folder's node_modules, so nothing from the
// web workspace is needed. DIGIT UI libraries and react-i18next are replaced by small stubs.
const testDir = __dirname;

module.exports = {
  rootDir: path.resolve(testDir, ".."),
  roots: ["<rootDir>/test", "<rootDir>/src"],
  testMatch: ["<rootDir>/test/**/*.test.js"],
  testPathIgnorePatterns: ["/node_modules/"],
  testEnvironment: "jsdom",
  moduleDirectories: [path.join(testDir, "node_modules"), "node_modules"],
  transform: { "\\.[jt]sx?$": ["babel-jest", { configFile: path.join(testDir, "babel.config.js") }] },
  moduleNameMapper: {
    "^@egovernments/digit-ui-components$": "<rootDir>/test/__mocks__/digitUiComponents.js",
    "^react-i18next$": "<rootDir>/test/__mocks__/reactI18next.js",
    "^react$": path.join(testDir, "node_modules/react"),
    "^react-dom(.*)$": path.join(testDir, "node_modules/react-dom$1"),
  },
  collectCoverageFrom: ["src/utils/campaignCalendar.js", "src/components/CalendarSharePopUps.js", "src/hooks/useCalendarEditSync.js"],
  coverageProvider: "v8",
  coverageDirectory: path.join(testDir, "coverage"),
  coverageThreshold: { global: { statements: 90, branches: 80, functions: 90, lines: 90 } },
};
