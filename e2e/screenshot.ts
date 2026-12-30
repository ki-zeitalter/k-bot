// Saves a picture of the app: npm run screenshot [-- --steps <Simulation Steps to advance first>]
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { serveBuild, TEST_BUILD } from "./serve.ts";

const FILE = "screenshots/app.png";

const { values } = parseArgs({
  options: { steps: { type: "string", default: "0" } },
});
if (!/^\d+$/.test(values.steps)) {
  throw new Error(`--steps must be a whole number, not "${values.steps}"`);
}
const steps = Number(values.steps);

const app = await serveBuild(TEST_BUILD);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(`${app.url}?paused`);
  await page.waitForFunction(() => window.testHook?.ready === true);
  await page.evaluate((count) => window.testHook!.advance(count), steps);
  await page.screenshot({ path: FILE });
  console.log(`Saved ${FILE} after ${steps} Simulation Steps`);
} finally {
  await browser.close();
  await app.close();
}
