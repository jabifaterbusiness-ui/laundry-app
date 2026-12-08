import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      strategies: "generateSW",
      workbox: {
        // The production JS bundle exceeds Workbox’s 2 MiB default precache limit.
        // Keep the app shell and its main bundle available for offline startup.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        globPatterns: ["**/*.{html,js,css,wasm,woff2,svg,png,jpg,jpeg,webp}"],
        navigateFallback: "/index.html",
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
      },
      manifest: {
        name: "Laundry Management",
        short_name: "Laundry",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#1d4ed8",
        icons: [
          {
            src: "/icons/laundryangel-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/icons/laundryangel-512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      },
      // Enable the same shell service worker during local acceptance so
      // cold-start behavior can be verified on localhost.
      devOptions: { enabled: true },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
   test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    globals: false,
    setupFiles: ["tests/setup.ts"],
  },
});
