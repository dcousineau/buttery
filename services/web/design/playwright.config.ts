import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "gallery.spec.ts",
  outputDir: "../dist/design-results",
  use: { channel: "chrome", baseURL: "http://127.0.0.1:4173", reducedMotion: "reduce" },
  webServer: {
    command: "pnpm exec vite preview --config design/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort",
    cwd: "..",
    url: "http://127.0.0.1:4173/design/index.html",
  },
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
});
