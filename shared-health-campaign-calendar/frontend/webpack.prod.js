const { merge } = require("webpack-merge");
const common = require("./webpack.common.js");

const plugins = [];
if (process.env.ANALYZE === "true") {
  const { BundleAnalyzerPlugin } = require("webpack-bundle-analyzer");
  plugins.push(new BundleAnalyzerPlugin());
}

module.exports = merge(common, {
  mode: "production",
  devtool: "source-map",
  output: {
    filename: "[name].[contenthash:8].js",
    chunkFilename: "[name].[contenthash:8].chunk.js",
  },
  optimization: {
    splitChunks: {
      chunks: "all",
      cacheGroups: {
        digit: {
          test: /[\\/]node_modules[\\/]@egovernments[\\/]/,
          name: "digit",
          priority: 10,
        },
        vendor: {
          test: /[\\/]node_modules[\\/]/,
          name: "vendors",
          priority: -10,
        },
      },
    },
  },
  performance: { hints: false },
  plugins,
});
