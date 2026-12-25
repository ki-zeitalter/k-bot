import { defineConfig } from "@playwright/test";

// Chromium only, headless: the one browser the Agent Dev Container has.
// Upgrading Playwright needs a matching Chromium, see docs/agent-container.md.
/** Set by the software factory, which looks for skipped tests (scripts/factory/skipped-tests.ts). */
const reportDir = process.env["TEST_REPORT_DIR"];

export default defineConfig({
  testDir: "e2e",
  // Software rendering is slow, and one browser at a time is enough for a few tests.
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: reportDir
    ? [["list"], ["json", { outputFile: `${reportDir}/playwright.json` }]]
    : "list",
});
