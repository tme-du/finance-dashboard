import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      src: "/src",
    },
  },
  server: {
    port: 8100,
    open: false,
    // Allow access through `tailscale serve` (https://<machine>.<tailnet>.ts.net)
    allowedHosts: [".ts.net"],
    proxy: {
      "/api": {
        target: "http://localhost:8101",
        changeOrigin: true,
      },
      "/health": {
        target: "http://localhost:8101",
        changeOrigin: true,
      },
    },
  },
});
