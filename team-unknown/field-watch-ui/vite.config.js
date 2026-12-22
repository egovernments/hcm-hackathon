import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// VITE_USE_MOCK=false sends /api and /health to the engine. In dev, Vite
// proxies them to VITE_API_PROXY (default http://localhost:8080). The browser
// signs in and sends its own token; the proxy adds nothing.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const engine = { target: env.VITE_API_PROXY || "http://localhost:8080", changeOrigin: true };
  return {
    plugins: [react()],
    server: {
      port: Number(env.PORT) || 5173,
      proxy: { "/api": engine, "/health": engine },
    },
    build: { sourcemap: false, chunkSizeWarningLimit: 900 },
    test: { environment: "jsdom", include: ["test/**/*.test.{js,jsx}"], unstubGlobals: true, unstubEnvs: true },
  };
});
