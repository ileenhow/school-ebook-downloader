import { resolve } from "node:path";
import { readdirSync } from "node:fs";
import { build, defineConfig } from "vite";

export default defineConfig({
  plugins: [{
    name: "standalone-content-script",
    buildStart() {
      // Content-only modules must also trigger rebuilds in pnpm dev.
      for (const file of readdirSync(resolve(__dirname, "src"), { recursive: true })) {
        if (/\.(ts|css)$/u.test(String(file))) this.addWatchFile(resolve(__dirname, "src", String(file)));
      }
    },
    async writeBundle() {
      // Static MV3 content scripts cannot import chunks shared with the background.
      await build({
        configFile: false,
        publicDir: false,
        build: {
          outDir: "dist",
          emptyOutDir: false,
          sourcemap: true,
          lib: {
            entry: resolve(__dirname, "src/content/index.ts"),
            name: "SchoolEbookContent",
            formats: ["iife"],
            fileName: () => "assets/content.js"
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
        background: resolve(__dirname, "src/background/index.ts")
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]"
      }
    }
  }
});
