import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  // When VITE_API_URL is set the browser talks directly to that origin —
  // the proxy is only used for local dev (no VITE_API_URL set).
  const backendTarget = env.VITE_API_URL || "http://localhost:3001";

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: backendTarget,
          changeOrigin: true,
          secure: backendTarget.startsWith("https"),
          rewrite: (p) => p.replace(/^\/api/, ""),
        },
        "/socket.io": {
          target: backendTarget,
          changeOrigin: true,
          secure: backendTarget.startsWith("https"),
          ws: true,
        },
      },
    },
  };
});
