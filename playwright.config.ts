import { defineConfig } from "@playwright/test";

// End-to-end tests: launch Chromium with the test build (dist-test/) loaded.
// Run with `npm run e2e`, which builds dist-test/ first.
export default defineConfig({
  testDir: "test/e2e",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
});
