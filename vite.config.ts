import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import babelConfig from "./babel.config.js";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react({
      // StyleX 的 JS 侧编译走 babel 管线；CSS 由 postcss 插件在 @stylex 指令处生成
      babel: {
        presets: babelConfig.presets,
        plugins: babelConfig.plugins,
      },
    }),
  ],
  clearScreen: false,
  server: {
    // 5173 常被其它项目的 dev server（electron-vite 等）占用，错开到 5174
    port: 5174,
    strictPort: true,
  },
  build: {
    target: "es2021",
    outDir: "dist",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/src/i18n/locales/")) return "translations";
          if (id.includes("/node_modules/")) return "vendor";
        },
      },
    },
  },
});
