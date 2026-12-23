import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// The API has no CORS headers, so the dev server forwards /api to it (same origin for the browser).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const target = env.MP_API_URL ?? "http://127.0.0.1:8000";
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { "/api": { target, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, "") } },
    },
  };
});
