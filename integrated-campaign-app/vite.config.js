import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// DIGIT_HOST=https://your-env  -> requests are proxied to that DIGIT environment.
// Without it `npm run dev` serves the same APIs from memory, with demo data.
const DIGIT_PATHS = ["/user", "/health-project", "/household", "/health-individual"];

const demoBackend = {
  name: "demo-digit-backend",
  async configureServer(server) {
    const { createDigitMock } = await import("./mock/server.js");
    server.middlewares.use(await createDigitMock());
  },
};

export default defineConfig(({ command }) => {
  const host = process.env.DIGIT_HOST;
  const demo = command === "serve" && !host;
  return {
    base: "./",
    plugins: [react(), ...(demo ? [demoBackend] : [])],
    define: { __DEMO__: JSON.stringify(demo) },
    server: {
      port: 5180,
      proxy: host ? Object.fromEntries(DIGIT_PATHS.map((path) => [path, { target: host, changeOrigin: true }])) : undefined,
    },
  };
});
