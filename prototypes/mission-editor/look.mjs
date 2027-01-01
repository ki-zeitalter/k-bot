// PROTOTYPE. Opens the page and takes pictures: node look.mjs <folder>
import { chromium } from "@playwright/test";
const out = process.argv[2];
const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 1600, height: 950 } });
p.on("pageerror", (e) => console.log("ERROR", e.message, e.stack?.slice(0, 300)));
p.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
const file = new URL("mission-editor.html", import.meta.url).href;
await p.goto(`${file}?variant=A`);
await p.waitForSelector("#loading", { state: "detached", timeout: 60000 });
await p.waitForTimeout(1500);
const shot = (n) => p.screenshot({ path: `${out}/${n}.png` });
await shot("start");
await p.getByRole("button", { name: "Close" }).click();
for (const v of ["A", "B", "C"]) { await p.evaluate((v) => { prototype.setVariant(v); prototype.select(["door-1"]); }, v); await p.waitForTimeout(1500); await shot(v); }
await b.close();
