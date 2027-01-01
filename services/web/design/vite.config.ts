import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Static preview only. No app server, auth, database or service worker.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [tailwindcss(), react()],
  build: { outDir: "dist/design", rolldownOptions: { input: "design/index.html" } },
});
