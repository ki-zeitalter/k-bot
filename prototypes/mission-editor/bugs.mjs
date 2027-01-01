// PROTOTYPE. Floor tiles and "Play from here", in several views: node bugs.mjs <folder>
import { chromium } from "@playwright/test";
const out = process.argv[2];
const b = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
async function go(scale, prepare, name) {
  const p = await b.newPage({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: scale });
  p.on("pageerror", (e) => console.log("ERROR", e.message, e.stack?.slice(0, 300)));
  await p.goto(`${new URL("mission-editor.html", import.meta.url).href}?variant=A`);
  await p.waitForSelector("#loading", { state: "detached", timeout: 60000 });
  await p.getByRole("button", { name: "Close" }).click(); await p.waitForTimeout(600);
  await prepare(p); await p.waitForTimeout(800);
  const spot = (x, z) => p.evaluate(([x, z]) => { const [a, c] = prototype.project(x, 0, z), r = document.querySelector("#scene").getBoundingClientRect(); return [a + r.left, c + r.top]; }, [x, z]);
  const tiles = () => p.evaluate(() => JSON.stringify(prototype.S.mission.floor.tiles));
  for (const [t, key] of [["Carpet", "carpet"], ["Metal plate", "plate"]]) {
    await p.locator("button.thing", { hasText: t }).click(); await p.waitForTimeout(300);
    for (const [x, z] of [[-3.5, -3.5], [-4.5, 5.5], [4.5, 4.5], [7.5, 5.5]]) {
      const q = await spot(x, z); await p.mouse.move(...q); await p.mouse.click(...q); await p.waitForTimeout(250);
      const got = JSON.parse(await tiles())[`${Math.floor(x)},${Math.floor(z)}`]?.type;
      console.log(got === key ? "ok  " : "FAIL", name, t, x, z, got);
    }
    await p.screenshot({ path: `${out}/${name}-${key}.png` });
  }
  await p.keyboard.press("Escape");
  for (const [x, z] of [[-3.5, 3], [5, 5.5], [-7.7, 0], [9, 7], [2, -3]]) {
    await p.getByRole("button", { name: "Play from here" }).click(); await p.waitForTimeout(250);
    const q = await spot(x, z); await p.mouse.move(...q); await p.waitForTimeout(100); await p.mouse.click(...q); await p.waitForTimeout(700);
    const got = await p.evaluate(() => { const a = prototype.S.play?.android; return a && [a.x, a.y, a.z]; });
    const inside = Math.abs(x) < 8 && Math.abs(z) < 6;
    const good = inside ? got && Math.hypot(got[0] - x, got[2] - z) < (x === -7.7 ? 1.5 : 0.75) && Math.abs(got[0]) < 7.61 && Math.abs(got[2]) < 5.61 : !got;
    console.log(good ? "ok  " : "FAIL", name, "play from", x, z, "->", got?.map((v) => v.toFixed(2)).join(" / ") ?? "not playing");
    await p.screenshot({ path: `${out}/${name}-play.png` });
    await p.evaluate(() => { prototype.stop(); prototype.setTool({ type: "select" }); }); await p.waitForTimeout(500);
  }
  await p.close();
}
await Promise.all([
  go(2, async () => {}, "normal"),
  go(1, async (p) => { await p.getByRole("button", { name: "From above" }).click(); }, "above"),
  go(1, async (p) => { await p.mouse.move(700, 300); await p.mouse.wheel(0, -500); await p.waitForTimeout(300); await p.mouse.wheel(0, 300); }, "zoomed"),
]);
await b.close();
