import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src/web"),
    },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "stellar-sdk",
              test: /node_modules\/(@stellar|stellar-base|js-xdr)/,
              priority: 20,
            },
            {
              name: "ui-vendor",
              test: /node_modules\/(react|react-dom|motion|framer-motion|lucide-react|radix-ui)/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
