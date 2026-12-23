/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// BASE_PATH lets the same build serve from a sub-path (GitHub Pages serves
// this repo at /svg-studio/). Local dev and preview use "/".
const base = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base,
  // Shown in the Document panel so it is obvious which version of the app is open.
  define: { __APP_BUILD__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      includeAssets: ["icons/*.png", "icons/icon.svg"],
      manifest: {
        name: "Radial Repeat Studio",
        short_name: "Radial Repeat",
        description: "Draw monads with Apple Pencil, repeat them radially, stack and animate them.",
        start_url: ".",
        scope: ".",
        display: "standalone",
        orientation: "any",
        background_color: "#1c1c21",
        theme_color: "#1c1c21",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // One starter motif is bigger than the whole app. Fetch it when its picture first shows, then keep it for offline.
        globIgnores: ["**/flowers-grouped-27-*.js"],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/flowers-grouped-27-[\w-]+\.js$/,
            handler: "CacheFirst",
            options: { cacheName: "large-motifs", expiration: { maxEntries: 2 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
  },
});
