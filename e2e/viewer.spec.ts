import { execFile, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { build } from "vite";
import { collectConsoleErrors } from "./console-errors.ts";

/** Starts the viewer as the code owner does, on any free port, and waits until it names its address. */
async function startViewer(): Promise<{ url: string; process: ChildProcess }> {
  const viewer = spawn(
    process.execPath,
    ["scripts/assets/view.ts", "--port=0"],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  for await (const line of createInterface({ input: viewer.stdout })) {
    const url = /http:\S+/.exec(line)?.[0];
    if (url) return { url, process: viewer };
  }
  throw new Error("The viewer ended without naming an address");
}

const test = base.extend<{ consoleErrors: void }, { viewerUrl: string }>({
  viewerUrl: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
    async ({}, use) => {
      const viewer = await startViewer();
      await use(viewer.url);
      viewer.process.kill();
      await once(viewer.process, "exit");
    },
    { scope: "worker" },
  ],
  baseURL: ({ viewerUrl }, use) => use(viewerUrl),
  consoleErrors: [
    async ({ page }, use) => {
      const errors = collectConsoleErrors(page);
      await use();
      expect(errors, "errors in the browser console").toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ viewport: { width: 640, height: 360 } });

async function openViewer(page: Page, query = "") {
  await page.goto(query);
  await expect(page.getByRole("main")).toHaveAttribute("aria-busy", "false");
}

async function middleOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Not on the screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("shows every asset of the repo, and the android at the size it has in the game", async ({
  page,
}) => {
  await openViewer(page);
  const assets = page.getByRole("navigation", { name: "Assets" });
  await expect(assets.getByRole("button")).toHaveText(
    readdirSync("assets", { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted(),
  );

  await assets.getByRole("button", { name: "android" }).click();
  await expect(page.getByRole("main")).toContainText("1.85 m high");
  await expect(page.getByRole("radio", { name: "Game size" })).toBeChecked();

  // The labels at both ends of the measuring rod beside the model: about 110 pixels on a screen of any size.
  const foot = await middleOf(page.getByText("0 m", { exact: true }));
  const top = await middleOf(page.getByText("1.85 m", { exact: true }));
  expect(top.x).toBeCloseTo(foot.x, 0);
  expect(foot.y - top.y).toBeGreaterThan(104);
  expect(foot.y - top.y).toBeLessThan(114);

  // In the game's view, +Z points to the lower left.
  const direction = await middleOf(page.getByText("+Z", { exact: true }));
  const canvas = await middleOf(page.locator("canvas"));
  expect(direction.x).toBeLessThan(canvas.x);
  expect(direction.y).toBeGreaterThan(canvas.y);
});

test("plays each clip of a model until the still pose is chosen", async ({
  page,
}) => {
  // A clip draws every frame, which takes long without a graphics card.
  await page.setViewportSize({ width: 400, height: 200 });
  await openViewer(page, "?asset=android");
  await page.getByRole("radio", { name: "Close up" }).check();
  const canvas = page.locator("canvas");
  const clips = page.getByRole("group", { name: "Clip" });
  await expect(clips.getByRole("button")).toHaveText([
    "Still pose",
    "walk",
    "run",
  ]);

  await clips.getByRole("button", { name: "Still pose" }).click();
  const still = await canvas.screenshot();
  expect((await canvas.screenshot()).equals(still)).toBe(true);

  for (const name of ["walk", "run"]) {
    await clips.getByRole("button", { name }).click();
    await expect
      .poll(async () => (await canvas.screenshot()).equals(still))
      .toBe(false);
    const moment = await canvas.screenshot();
    await expect
      .poll(async () => (await canvas.screenshot()).equals(moment))
      .toBe(false);
  }

  await clips.getByRole("button", { name: "Still pose" }).click();
  await expect
    .poll(async () => (await canvas.screenshot()).equals(still))
    .toBe(true);
});

test("a model chosen again while it loads is shown once", async ({ page }) => {
  await openViewer(page, "?asset=landing");
  await page.getByRole("button", { name: "android" }).dblclick();
  const clips = page.getByRole("group", { name: "Clip" });
  await expect(clips.getByRole("button", { name: "run" })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(clips.getByRole("button")).toHaveCount(3);
});

test("plays a sound to its end, or in a loop until it is stopped", async ({
  page,
}) => {
  await openViewer(page, "?asset=landing");
  await expect(page.getByRole("main")).toContainText(/landing: \d+\.\d\d s/);
  const play = page.getByRole("button", { name: "Play" });
  const stop = page.getByRole("button", { name: "Stop" });
  await play.click();
  await expect(stop).toBeVisible();
  // The browser reports the end only of a sound that was really played.
  await expect(play).toBeVisible();

  await page.getByRole("checkbox", { name: "Loop" }).check();
  await play.click();
  await page.waitForTimeout(1500);
  await expect(stop).toBeVisible();

  // Another asset is not shown to the sound of this one.
  await page.getByRole("button", { name: "station-hum" }).click();
  await expect(play).toBeVisible();
});

const run = promisify(execFile);

const takePictures = (...args: string[]) =>
  run(process.execPath, ["e2e/asset-pictures.ts", ...args]);

const clipMoments = (clip: string) =>
  [1, 2, 3, 4].map((moment) => `clip-${clip}-${moment}.png`);

test("one command saves pictures of an asset: game size, from several sides, and moments of each clip", async () => {
  test.setTimeout(120_000);
  const folder = "screenshots/assets/android";
  const { stdout } = await takePictures("android");
  expect(stdout).toContain(folder);
  const names = [
    "close-up-back.png",
    "close-up-front.png",
    "close-up-left.png",
    "close-up-right.png",
    "game-size.png",
    ...clipMoments("run"),
    ...clipMoments("walk"),
  ];
  expect(readdirSync(folder).toSorted()).toEqual(names.toSorted());

  // Each shows something else, and pictures of the same asset are the same each time.
  const read = () =>
    names.map((name) => readFileSync(join(folder, name), "base64"));
  const first = read();
  expect(new Set(first).size).toBe(names.length);
  const outdated = join(folder, "clip-removed-1.png");
  writeFileSync(outdated, "");
  await takePictures("android");
  expect(read()).toEqual(first);
  expect(existsSync(outdated)).toBe(false);
});

test("the command for pictures explains which assets it can show", async () => {
  for (const name of ["no-such-asset", "landing"])
    await expect(takePictures(name)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(/models: android\b/),
    });
});

// oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
test("the viewer is not part of the normal build", async ({}, testInfo) => {
  const outDir = testInfo.outputPath("normal-build");
  await build({ logLevel: "error", build: { outDir } });
  const published = readdirSync(outDir, {
    recursive: true,
    withFileTypes: true,
  }).filter((entry) => entry.isFile());
  expect(published.filter(({ name }) => name.endsWith(".html"))).toHaveLength(
    1,
  );
  for (const { parentPath, name } of published)
    expect(readFileSync(join(parentPath, name), "latin1")).not.toMatch(
      /asset viewer|assetViewer/i,
    );
});
