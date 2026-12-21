import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Hermes Desktop Web — static SPA, served like the official Webapp bundle.
// No server code runs here; the BFF (server/) is a separate Node process.
export default defineConfig({
  build: {
    chunkSizeWarningLimit: 600,
    sourcemap: false,
  },
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Dev only: the browser talks to the BFF on the same origin, exactly
      // like production. The BFF (server/) must be running (`npm run bff:dev`).
      "/bff": {
        changeOrigin: false,
        target: "http://127.0.0.1:8787",
        ws: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
  },
});
