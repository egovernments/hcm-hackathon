module.exports = {
  presets: [
    ["@babel/preset-env", { targets: "defaults" }],
    ["@babel/preset-react", { runtime: "automatic" }],
  ],
  // Jest runs in Node, so compile for the Node version running the tests.
  env: { test: { presets: [["@babel/preset-env", { targets: { node: "current" } }]] } },
};
