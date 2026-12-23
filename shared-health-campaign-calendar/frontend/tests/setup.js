import "@testing-library/jest-dom";

// Each test file starts with no runtime config and empty browser storage.
beforeEach(() => {
  delete window.globalConfigs;
  window.localStorage.clear();
  window.sessionStorage.clear();
});
