import { resolve } from "node:path";
import { build, defineConfig } from "vite";

export default defineConfig({
  plugins: [{
    name: "standalone-content-script",
    async writeBundle() {
      // Sharing the reader with the background must not emit ESM in a static content script.
      await build({
        configFile: false,
        publicDir: false,
        build: {
          outDir: "dist", emptyOutDir: false, sourcemap: true,
          lib: {
            entry: resolve(__dirname, "src/content/index.ts"), name: "SchoolEbookContent",
            formats: ["iife"], fileName: () => "assets/content.js"
          }
        }
      });
    }
  }],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, "popup.html"),
        background: resolve(__dirname, "src/background/index.ts"),
        content: resolve(__dirname, "src/content/index.ts")
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]"
      }
    }
  }
});
