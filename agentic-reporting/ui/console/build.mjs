// src/ -> web/app.js and web/app.css. Uses v1's installed Preact and esbuild, so nothing is installed twice.
import { createRequire } from "node:module";
import { join } from "node:path";
const app = join(import.meta.dirname, "../app"), { build } = createRequire(join(app, "package.json"))("esbuild");
await build({ entryPoints: [join(import.meta.dirname, "src/app.tsx")], outdir: process.env.OUT ?? join(import.meta.dirname, "web"), bundle: true, minify: true, format: "esm", target: "es2022", jsx: "automatic", jsxImportSource: "preact", nodePaths: [join(app, "node_modules")], logLevel: "info" });
