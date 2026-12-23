import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fieldwatchAi } from "./server/ai/index.js";

// VITE_USE_MOCK=false sends /fieldwatch (the engine's v1 calls), /api and
// /health to the engine. In dev, Vite proxies them to VITE_API_PROXY (default http://localhost:8080). The browser
// signs in and sends its own token; the proxy adds nothing.
//
// The comment check is answered by this dev server at /ai, with the Claude
// API key in FIELDWATCH_ANTHROPIC_API_KEY from .env.local: no VITE_ prefix,
// so it is never bundled. A built site has no /ai and skips the check. See
// server/ai.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const engine = { target: env.VITE_API_PROXY || "http://localhost:8080", changeOrigin: true };
  return {
    plugins: [react(), fieldwatchAi(env)],
    server: {
      port: Number(env.PORT) || 5173,
      proxy: { "/fieldwatch": engine, "/api": engine, "/health": engine },
    },
    build: { sourcemap: false, chunkSizeWarningLimit: 900 },
    test: { environment: "jsdom", include: ["test/**/*.test.{js,jsx}"], unstubGlobals: true, unstubEnvs: true },
  };
});
