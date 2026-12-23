import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const local = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The published DIGIT libraries bundle registers its chunks on `this`, which is undefined
 * in an ES module. Point it at the global object instead.
 */
const digitLibrariesFix = {
  name: "digit-libraries-global",
  enforce: "pre",
  transform(code, id) {
    if (!id.includes("digit-ui-libraries/dist")) return null;
    return code.replace(/this\.webpackChunk_/g, "self.webpackChunk_");
  },
};

export default defineConfig({
  // The backend serves the built files from /static.
  base: "/static/",
  plugins: [digitLibrariesFix, react()],
  resolve: {
    // Without this the library gets its own copy of react-i18next, which is never initialised.
    alias: { "react-i18next": local("./node_modules/react-i18next/dist/es/index.js") },
  },
  // The DIGIT component library is one large bundle.
  build: {
    chunkSizeWarningLimit: 8000,
    // Two pages: the chat screen, and the Report Assistant prototype.
    rollupOptions: { input: { main: local("./index.html"), assistant: local("./assistant.html") } },
  },
  server: {
    // `npm run dev` talks to the backend started by backend/run.sh.
    proxy: Object.fromEntries(["/datasets", "/campaigns", "/campaign", "/chat", "/reports"].map((path) => [path, "http://127.0.0.1:8100"])),
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.js"],
  },
});
