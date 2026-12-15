// Builds the React frontend and routes development API requests to Express.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const target = process.env.API_TARGET || "http://127.0.0.1:3000";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  esbuild: { jsx: "automatic" },
  server: {
    proxy: { "^/seats$": target, "^/holds(?:/|$)": target },
  },
});
