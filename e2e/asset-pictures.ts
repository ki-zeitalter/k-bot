// Saves pictures of a model, taken in the asset viewer: npm run assets:pictures -- <asset>
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "@playwright/test";
import { runCommand, UsageError } from "../scripts/assets/command.ts";
import { serveViewer } from "../scripts/assets/viewer-server.ts";
import type { Picture } from "../src/viewer/viewer-hook.ts";

const FOLDER = "screenshots/assets";
/** Shows the asset at the size it has on a screen 1080 pixels high, with fewer pixels to draw. */
const GAME_SIZE = { width: 960, height: 540 };
const CLOSE_UP = { width: 720, height: 720 };
const MOMENTS_PER_CLIP = 4;

/** Seen by the model itself, which faces +Z: its left is +X. */
const SIDES = { front: 0, left: 90, back: 180, right: 270 };

async function savePicture(page: Page, path: string, picture: Picture) {
  await page.setViewportSize(
    picture.view === "game-size" ? GAME_SIZE : CLOSE_UP,
  );
  await page.evaluate(async (wanted) => {
    window.assetViewer!.pose(wanted);
    // The first frame may have been requested before the pose; the second one surely shows it.
    for (let i = 0; i < 2; i++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  }, picture);
  await page.screenshot({ path });
}

async function listPictures(page: Page): Promise<Record<string, Picture>> {
  const pictures: Record<string, Picture> = {
    "game-size": { view: "game-size" },
  };
  for (const [name, turn] of Object.entries(SIDES))
    pictures[`close-up-${name}`] = {
      view: "close-up",
      side: { turn, tilt: 10 },
    };
  const clips = await page.evaluate(() => window.assetViewer!.clips);
  for (const { name, duration } of clips)
    for (let moment = 0; moment < MOMENTS_PER_CLIP; moment++)
      pictures[`clip-${name}-${moment + 1}`] = {
        view: "close-up",
        // From the side, legs and arms show best.
        side: { turn: 60, tilt: 10 },
        clip: { name, time: (moment / MOMENTS_PER_CLIP) * duration },
      };
  return pictures;
}

async function openAsset(page: Page, url: string, asset: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(`${url}?asset=${encodeURIComponent(asset)}`);
  await page.waitForSelector("main[aria-busy=false]");
  const models = await page.evaluate(() => window.assetViewer!.models);
  if (!models.includes(asset))
    throw new UsageError(
      `There are no pictures of "${asset}", only of models: ${models.join(", ")}`,
    );
  if (errors.length > 0) throw new Error(errors.join("\n"));
}

await runCommand("npm run assets:pictures -- <asset>", async () => {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [asset, ...others] = positionals;
  if (!asset || others.length > 0) throw new UsageError("Name one asset.");

  const viewer = await serveViewer(0);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await openAsset(page, viewer.url, asset);
    const folder = join(FOLDER, asset);
    // Pictures of a clip that the model no longer has would mislead.
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    for (const [name, picture] of Object.entries(await listPictures(page))) {
      const path = join(folder, `${name}.png`);
      await savePicture(page, path, picture);
      console.log(`Saved ${path}`);
    }
  } finally {
    await browser.close();
    await viewer.close();
  }
});
