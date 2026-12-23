// Stand-in for DIGIT's libraries package. Tests set what Request resolves to.
module.exports = {
  Request: jest.fn(),
  initLibraries: jest.fn(() => Promise.resolve()),
  Hooks: {},
};
