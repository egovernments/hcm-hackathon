/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// In development the dev server forwards /api to the engine, so the browser sees one origin (the engine sets no CORS headers).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const target = env.NIRAMAYA_API_URL ?? "http://127.0.0.1:8099";
  return {
    plugins: [react()],
    server: { port: 5173, proxy: { "/api": { target, changeOrigin: true } } },
    // Tests run in a light browser-like DOM with no network: the API is always faked.
    test: { environment: "happy-dom", setupFiles: ["./src/test/setup.ts"], css: false, restoreMocks: true },
  };
});
