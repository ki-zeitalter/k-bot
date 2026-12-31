import { defineConfig } from "@playwright/test";

// Chromium only, headless: the one browser the Agent Dev Container has.
// Upgrading Playwright needs a matching Chromium, see docs/agent-container.md.
/** Set by the software factory, which looks for skipped tests (scripts/factory/skipped-tests.ts). */
const reportDir = process.env["TEST_REPORT_DIR"];

export default defineConfig({
  testDir: "e2e",
  // Software rendering is slow, so one browser at a time. In CI, the tests have the runner to themselves.
  workers: process.env["CI"] ? 2 : 1,
  // Most tests are in one file. Without this, a second worker would get only the other file.
  fullyParallel: true,
  // Every key press waits for a frame, and software rendering takes about ten times as long for one at 1280x720.
  use: { viewport: { width: 320, height: 180 } },
  forbidOnly: Boolean(process.env["CI"]),
  reporter: reportDir
    ? [["list"], ["json", { outputFile: `${reportDir}/playwright.json` }]]
    : "list",
});
