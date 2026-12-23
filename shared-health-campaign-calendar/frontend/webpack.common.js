/**
 * Shared webpack config. Mirrors DIGIT-Frontend/health/micro-ui-react19/web/webpack.common.js
 * so the @egovernments packages resolve the same way they do in HCM Console
 * (one copy of react, react-dom, react-query and each @egovernments package).
 */
const path = require("path");
const webpack = require("webpack");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const CopyWebpackPlugin = require("copy-webpack-plugin");
const dotenv = require("dotenv");
const packageJson = require("./package.json");

// The app is served under this path, e.g. /calendar/. Override with PUBLIC_PATH.
const publicPath = process.env.PUBLIC_PATH || packageJson.homepage || "/";

// Only REACT_APP_* variables from .env reach the browser bundle.
const envFile = dotenv.config().parsed || {};
const envKeys = Object.entries(envFile)
  .filter(([key]) => key.startsWith("REACT_APP_"))
  .reduce((acc, [key, val]) => {
    acc[`process.env.${key}`] = JSON.stringify(val);
    return acc;
  }, {});

const nm = (pkg) => path.resolve(__dirname, "node_modules", pkg);

module.exports = {
  entry: path.resolve(__dirname, "src/index.js"),
  module: {
    rules: [
      {
        test: /\.(js|jsx)$/,
        exclude: /node_modules/,
        use: "babel-loader",
      },
      {
        test: /\.css$/i,
        use: ["style-loader", "css-loader"],
      },
      {
        test: /\.(png|svg|jpg|jpeg|gif)$/i,
        type: "asset/resource",
      },
      {
        test: /\.(woff|woff2|eot|ttf|otf)$/i,
        type: "asset/resource",
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: path.resolve(__dirname, "public/index.html"),
      publicPath,
    }),
    // globalConfigs.js is copied as-is so each environment can replace it without a rebuild,
    // the same way DIGIT deployments swap their globalConfigs file.
    new CopyWebpackPlugin({
      patterns: [{ from: path.resolve(__dirname, "public"), globOptions: { ignore: ["**/index.html"] } }],
    }),
    new webpack.DefinePlugin({
      ...envKeys,
      "process.env.PUBLIC_PATH": JSON.stringify(publicPath),
      "process.env.APP_VERSION": JSON.stringify(packageJson.version),
    }),
    new webpack.ProvidePlugin({
      process: "process/browser",
      React: "react",
    }),
  ],
  resolve: {
    extensions: [".js", ".jsx"],
    alias: {
      react: nm("react"),
      "react-dom": nm("react-dom"),
      "react/jsx-runtime": nm("react/jsx-runtime.js"),
      "react-dom/client": nm("react-dom/client.js"),
      "react-query": require.resolve("@tanstack/react-query"),
      "@egovernments/digit-ui-libraries": nm("@egovernments/digit-ui-libraries"),
      "@egovernments/digit-ui-components": nm("@egovernments/digit-ui-components"),
      "@egovernments/digit-ui-react-components": nm("@egovernments/digit-ui-react-components"),
      "@egovernments/digit-ui-svg-components": nm("@egovernments/digit-ui-svg-components"),
      "@src": path.resolve(__dirname, "src"),
      // Shared reference data (codes, names, colours): ../master-data, read by the website and the services.
      "@master-data": path.resolve(__dirname, "../master-data"),
    },
    fallback: {
      fs: false,
      path: false,
      crypto: false,
      stream: false,
      buffer: false,
      url: false,
    },
  },
  output: {
    path: path.resolve(__dirname, "build"),
    clean: true,
    publicPath,
  },
};
