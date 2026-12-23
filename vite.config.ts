import { defineConfig } from "vite";

// Relative base works on GitHub Pages project sites and any static host subpath.
// Override with VITE_BASE=/ for a root host, or VITE_BASE=/live-moon/ for a fixed prefix.
const base = process.env.VITE_BASE || "./";

export default defineConfig({
  base,
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
