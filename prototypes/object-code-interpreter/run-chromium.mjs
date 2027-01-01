// PROTOTYPE. Opens the finished page in Playwright's Chromium.
import { chromium } from "@playwright/test";
const browser = await chromium.launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("page error", e));
await page.goto(new URL(process.argv[2] ?? "interpreter-test.html", import.meta.url).href);
await page.waitForFunction("window.done || document.getElementById('status').textContent.startsWith('Failed')", null, { timeout: 55000 }).catch((e) => console.log(e.message));
console.log(await page.textContent("#status"));
console.log(await page.inputValue("#text"));
await browser.close();
