/* Global config for the Six PM Sharp console build: the hackathon sandbox's public console config (tenant kb), plus the address of
   the Supervisor Next Best Action service. It holds no keys. */
var globalConfigs = (function () {
  var contextPath = "console";
  var configModuleName = "commonHCMUiConfig";
  var stateTenantId = "kb";
  var gmaps_api_key = "";
  var googleClientId = "";
  var googleTenantId = "kb";
  var centralInstanceEnabled = false;
  var localeRegion = "IN";
  var localeDefault = "en";
  var coreLocale = "hcm";
  var hierarchyType = "MICROPLAN";

  // Service context paths
  var mdmsContext = "mdms-v2";
  var hrmsContext = "egov-hrms";
  var projectContext = "project";
  var individualContext = "individual";
  var attendanceContext = "health-attendance";
  var musterRollContext = "health-muster-roll";
  var expenseContext = "health-expense";
  var expenseCalculatorContext = "health-expense-calculator";
  var healthServiceRequestContext = "service-request";
  var pgrContext = "pgr-services";


  // Asset & branding URLs
  var assetS3Bucket = "egov-uat-asset";
  var footerBWLogoURL =
  "https://hcm.egov-hack.fw-labs.in/hcm-assets/digit-footer-bw.png";
  var footerLogoURL =
    "https://hcm.egov-hack.fw-labs.in/hcm-assets/digit-footer.png";
  var digitHomeURL = "https://www.digit.org/";
  var calculationPageAssets = "https://egov-health-dev-assets.s3.ap-south-1.amazonaws.com/calculation-page-assets/";

  // Role & feature configs
  var invalidEmployeeRoles = ["CBO_ADMIN", "ORG_ADMIN", "ORG_STAFF", "SYSTEM"];
  var mdmsFeatures = {
    bulkDownload: true,
    bulkUpload: true,
    JSONEdit: true
  };
  var uiThemeConfig = {
    headerTheme: "light",
    sideNavTheme: "light",
    sideNavVariant: "primary"
  };

  var getConfig = function (key) {
    if (key === "NEXT_BEST_ACTION_URL") {
      return "/six-pm-sharp/";
    } else if (key === "STATE_LEVEL_TENANT_ID") {
      return stateTenantId;
    } else if (key === "GMAPS_API_KEY") {
      return gmaps_api_key;
    } else if (key === "ROLE_BASED_HOMECARD") {
      return true;
    } else if (key === "HEADER_THEME") {
      return uiThemeConfig?.headerTheme;
    } else if (key === "SIDENAV_THEME") {
      return uiThemeConfig?.sideNavTheme;
    } else if (key === "SIDENAV_VARIANT") {
      return uiThemeConfig?.sideNavVariant;
    } else if (key === "ENABLE_SINGLEINSTANCE") {
      return centralInstanceEnabled;
    } else if (key === "DIGIT_FOOTER_BW") {
      return footerBWLogoURL;
    } else if (key === "DIGIT_FOOTER") {
      return footerLogoURL;
    } else if (key === "DIGIT_HOME_URL") {
      return digitHomeURL;
    } else if (key === "S3BUCKET") {
      return assetS3Bucket;
    } else if (key === "CONTEXT_PATH") {
      return contextPath;
    } else if (key === "UICONFIG_MODULENAME") {
      return configModuleName;
    } else if (key === "LOCALE_REGION") {
      return localeRegion;
    } else if (key === "LOCALE_DEFAULT") {
      return localeDefault;
    } else if (key === "ENABLE_JSON_EDIT") {
      return mdmsFeatures?.JSONEdit;
    } else if (key === "ENABLE_MDMS_BULK_UPLOAD") {
      return mdmsFeatures?.bulkUpload;
    } else if (key === "ENABLE_MDMS_BULK_DOWNLOAD") {
      return mdmsFeatures?.bulkDownload;
    } else if (key === "MDMS_CONTEXT_PATH") {
      return mdmsContext;
    } else if (key === "MDMS_V2_CONTEXT_PATH") {
      return mdmsContext;
    } else if (key === "MDMS_V1_CONTEXT_PATH") {
      return mdmsContext;
    } else if (key === "HRMS_CONTEXT_PATH") {
      return hrmsContext;
    } else if (key === "PROJECT_CONTEXT_PATH") {
      return projectContext;
    } else if (key === "PROJECT_SERVICE_PATH") {
      return projectContext;
    } else if (key === "HIERARCHY_TYPE") {
      return hierarchyType;
    } else if (key === "INDIVIDUAL_CONTEXT_PATH") {
      return individualContext;
    } else if (key === "ATTENDANCE_CONTEXT_PATH") {
      return attendanceContext;
    } else if (key === "MUSTER_ROLL_CONTEXT_PATH") {
      return musterRollContext;
    } else if (key === "EXPENSE_CONTEXT_PATH") {
      return expenseContext;
    } else if (key === "EXPENSE_CALCULATOR_CONTEXT_PATH") {
      return expenseCalculatorContext;
    } else if (key === "CALCULATION_PAGE_ASSETS") {
      return calculationPageAssets;
    } else if (key === "CORE_UI_MODULE_LOCALE_PREFIX") {
      return coreLocale;
    } else if (key === "INVALIDROLES") {
      return invalidEmployeeRoles;
    } else if (key === "GOOGLE_CLIENT_ID") {
      return googleClientId;
    } else if (key === "GOOGLE_TENANT_ID") {
      return googleTenantId;
    } else if(key === "SERVICE_REQUEST_CONTEXT_PATH"){
      return healthServiceRequestContext;
    } else if (key === "PGR_CONTEXT_PATH") {
      return pgrContext;
    } else if (key === "PGR_SERVICE_PATH") {
      return pgrContext;
    } 
  };
  return {
    getConfig
  };
})();

/* Lab workaround, 11 Dec 2026, for console build egovio/console:master-a5c7a91.
   The modules campaign-manager and health-dss both register Digit.Customizations.commonUiConfig.MyCampaignConfigOngoing.
   health-dss starts last and overwrites the campaign version. The "Ongoing" tab of My campaigns then sends a
   ProjectStaff search to project-factory, which answers 400 "CampaignDetails is required".
   This script keeps both versions and selects one by the page address. Remove it when eGov's build has no such collision. */
(function () {
  var camp = null;
  function isDss(o) { try { return String(o.preProcess).indexOf("ProjectStaff") >= 0; } catch (e) { return false; } }
  function fix(cfg) {
    if (!cfg || typeof cfg !== "object") return cfg;
    var cur = cfg.MyCampaignConfigOngoing;
    if (!cur || cur.__labDispatch) return cfg;
    if (!isDss(cur)) { camp = cur; return cfg; }
    if (!camp) return cfg;
    var dss = cur, d = { __labDispatch: true };
    Object.keys(Object.assign({}, dss, camp)).forEach(function (k) {
      if (typeof dss[k] === "function" || typeof camp[k] === "function") {
        d[k] = function () {
          var src = /\/dss\//.test(window.location.pathname) ? dss : camp;
          var f = src[k];
          return typeof f === "function" ? f.apply(src, arguments) : f;
        };
      } else { d[k] = camp[k] !== undefined ? camp[k] : dss[k]; }
    });
    cfg.MyCampaignConfigOngoing = d;
    return cfg;
  }
  function install() {
    window.Digit = window.Digit || {};
    var C = window.Digit.Customizations || {};
    var desc = Object.getOwnPropertyDescriptor(C, "commonUiConfig");
    if (desc && desc.get && desc.get.__lab) return;
    var val = fix(C.commonUiConfig);
    var getter = function () { return val; };
    getter.__lab = true;
    Object.defineProperty(C, "commonUiConfig", { configurable: true, enumerable: true, get: getter, set: function (v) { val = fix(v); } });
    window.Digit.Customizations = C;
  }
  try { install(); } catch (e) {}
  var n = 0;
  var t = setInterval(function () { try { install(); } catch (e) {} if (++n > 600) clearInterval(t); }, 100);
})();
