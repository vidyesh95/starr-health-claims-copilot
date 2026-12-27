import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Host header is left alone, so the API's Origin check sees the dev server's host.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { "/api": { target: process.env.API_URL ?? "http://localhost:8080", changeOrigin: false } } },
});
