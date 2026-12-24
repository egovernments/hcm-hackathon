(function () {
  var base = window.globalConfigs;
  var local = {
    CONTEXT_PATH: "dashboard-ui",
    REPORT_SERVICE_URL: "/report-service/v1"
  };
  window.globalConfigs = {
    getConfig: function (key) {
      return key in local ? local[key] : base && base.getConfig(key);
    }
  };
})();
