import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  builder: {},
  build: { sourcemap: true },
  environments: {
    client: {
      build: {
        // Both watchers write to dist. Only a production build cleans it first.
        emptyOutDir: mode !== "development",
        rollupOptions: {
          input: {
            popup: resolve(__dirname, "popup.html"),
            offscreen: resolve(__dirname, "offscreen.html"),
            background: resolve(__dirname, "src/background/index.ts")
          },
          output: {
            entryFileNames: "assets/[name].js",
            chunkFileNames: "assets/[name].js",
            assetFileNames: "assets/[name][extname]"
          }
        }
      }
    },
    // Chrome's static content script must be self-contained.
    content: {
      consumer: "client",
      build: {
        emptyOutDir: false,
        copyPublicDir: false,
        lib: {
          entry: resolve(__dirname, "src/content/index.ts"),
          name: "SchoolEbookContent",
          formats: ["iife"],
          fileName: () => "assets/content.js"
        }
      }
    }
  }
}));
