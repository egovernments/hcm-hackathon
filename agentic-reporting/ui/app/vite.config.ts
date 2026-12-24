import { existsSync } from "node:fs";
import { defineConfig } from "vite";
// The reading page (src/read/) has its own small script for questions. Its server code finds the built name in dist/.vite/manifest.json.
const READ_ASK = "src/read/ask.tsx";
// One small runtime for both halves: the editor is written for React and runs on Preact's compatible layer, like Home and Ask.
export default defineConfig({
  base: `${process.env.BASE_PATH ?? ""}/`, // a path of its own on a shared name (src/base.ts, server/base.mjs)
  plugins: [{ name: "shared-under-base", transformIndexHtml: { order: "post", handler: (html) => html.replace(/(href|src)="\/shared\//g, `$1="${process.env.BASE_PATH ?? ""}/shared/`) } }],
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  resolve: { alias: { "react-dom/client": "preact/compat/client", "react-dom": "preact/compat", "react/jsx-runtime": "preact/jsx-runtime", react: "preact/compat" }, dedupe: ["preact"] },
  build: { outDir: "dist", manifest: true, rollupOptions: { input: ["index.html", ...(existsSync(READ_ASK) ? [READ_ASK] : [])] }, target: "es2022", chunkSizeWarningLimit: 900 },
});
