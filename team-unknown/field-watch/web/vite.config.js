import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// VITE_USE_MOCK=false sends /api to the engine. In dev, Vite proxies /api to
// VITE_API_PROXY (default http://localhost:8080); the SSE stream is proxied
// too. The engine wants `Authorization: Bearer <FIELDWATCH_ACCESS_TOKEN>` on
// every /api call. The proxy adds it here, in Node, from .env.local: the name
// has no VITE_ prefix, so Vite never puts it in the browser bundle.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const token = env.FIELDWATCH_ACCESS_TOKEN;
  return {
    plugins: [react()],
    server: {
      port: Number(env.PORT) || 5173,
      proxy: {
        "/api": {
          target: env.VITE_API_PROXY || "http://localhost:8080",
          changeOrigin: true,
          ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
        },
      },
    },
    build: { sourcemap: false, chunkSizeWarningLimit: 900 },
  };
});
