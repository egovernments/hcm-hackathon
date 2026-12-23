const path = require("path");
const { merge } = require("webpack-merge");
const common = require("./webpack.common.js");

const publicPath = common.output.publicPath;

// HCM / DIGIT services used by the calendar. Everything else stays local.
const HCM_PATHS = [
  "/project-factory",
  "/health-project",
  "/project",
  "/boundary-service",
  "/egov-mdms-service",
  "/mdms-v2",
  "/localization",
  "/user",
];

module.exports = merge(common, {
  mode: "development",
  devtool: "eval-source-map",
  output: {
    filename: "[name].bundle.js",
    chunkFilename: "[name].chunk.js",
  },
  devServer: {
    port: process.env.PORT || 3000,
    hot: true,
    open: [publicPath],
    static: { directory: path.join(__dirname, "public"), publicPath },
    historyApiFallback: { index: `${publicPath}index.html` },
    // The app lives under /calendar/; a bare http://localhost:3000 would show a blank page, so send it there.
    setupMiddlewares: (middlewares, devServer) => {
      if (publicPath !== "/") devServer.app.get("/", (req, res) => res.redirect(publicPath));
      return middlewares;
    },
    client: { overlay: { errors: true, warnings: false } },
    proxy: [
      {
        context: HCM_PATHS,
        target: process.env.REACT_APP_HCM_PROXY || "https://unified-qa.digit.org",
        changeOrigin: true,
        secure: false,
      },
      {
        // The calendar's own backend (shared-health-campaign-calendar/Backend/campaign-calendar-service),
        // deployed on the hackathon sandbox. For a local backend: REACT_APP_CALENDAR_API_PROXY=http://localhost:8080
        context: ["/campaign-calendar"],
        target: process.env.REACT_APP_CALENDAR_API_PROXY || "https://calendar-exceptionhandlers.hack.digit.org",
        changeOrigin: true,
        // Through this proxy the browser only talks to localhost, so CORS does not apply. Drop the browser's
        // Origin (the deployed service only allows its own sites and answers others with 403) and its
        // localhost cookies, which are not meant for the calendar service.
        onProxyReq: (proxyReq) => {
          proxyReq.removeHeader("origin");
          proxyReq.removeHeader("cookie");
        },
      },
    ],
  },
});
