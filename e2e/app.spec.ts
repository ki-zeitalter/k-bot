import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve as resolvePath } from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { test as base, expect, type Page } from "@playwright/test";
import { build } from "vite";
import type { Position } from "../src/simulation/index.ts";
import { collectConsoleErrors } from "./console-errors.ts";
import { serveBuild, TEST_BUILD } from "./serve.ts";

const test = base.extend<
  { consoleErrors: string[]; allowConsoleErrors: boolean },
  { appUrl: string }
>({
  allowConsoleErrors: [false, { option: true }],
  appUrl: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
    async ({}, use) => {
      const app = await serveBuild(TEST_BUILD);
      await use(app.url);
      await app.close();
    },
    { scope: "worker" },
  ],
  baseURL: ({ appUrl }, use) => use(appUrl),
  // Applies to every test in this file.
  consoleErrors: [
    async ({ page, allowConsoleErrors }, use) => {
      const errors = collectConsoleErrors(page);
      await use(errors);
      if (!allowConsoleErrors) {
        expect(errors, "errors in the browser console").toEqual([]);
      }
    },
    { auto: true },
  ],
});

const objectPosition = (page: Page) =>
  page.evaluate(() => window.testHook!.state.object);

const startedSounds = (page: Page) =>
  page.evaluate(() => window.testHook!.startedSounds);

const isMuted = (page: Page) => page.evaluate(() => window.testHook!.muted);

const playingClip = (page: Page) => page.evaluate(() => window.testHook!.clip);

async function openApp(page: Page, path = "/") {
  await page.goto(path);
  await page.waitForFunction(() => window.testHook?.ready === true);
}

const START = { x: 0, y: 0, z: 0 };

/** How far the object is from the center, in meters along the ground. */
async function distanceFromStart(page: Page) {
  const { x, z } = await objectPosition(page);
  return Math.hypot(x, z);
}

/** The way on the screen from one position to another, in CSS pixels; x points right and y down. */
async function wayOnScreen(page: Page, from: Position, to: Position) {
  const [start, end] = await page.evaluate(
    (positions) => positions.map((p) => window.testHook!.toScreen(p)),
    [from, to],
  );
  return { x: end!.x - start!.x, y: end!.y - start!.y };
}

for (const { direction, keys, right, down } of [
  { direction: "up", keys: ["ArrowUp", "KeyW"], right: 0, down: -1 },
  { direction: "down", keys: ["ArrowDown", "KeyS"], right: 0, down: 1 },
  { direction: "left", keys: ["ArrowLeft", "KeyA"], right: -1, down: 0 },
  { direction: "right", keys: ["ArrowRight", "KeyD"], right: 1, down: 0 },
])
  test(`${keys.join(" and ")} walk ${direction} on the screen at 2 m/s`, async ({
    page,
  }) => {
    for (const key of keys) {
      await openApp(page, "/?paused");
      await page.keyboard.down(key);
      await page.evaluate(() => window.testHook!.advance(60));
      await page.keyboard.up(key);

      expect(await distanceFromStart(page)).toBeCloseTo(2);
      const way = await wayOnScreen(page, START, await objectPosition(page));
      const length = Math.hypot(way.x, way.y);
      expect(length).toBeGreaterThan(5);
      expect(way.x / length).toBeCloseTo(right);
      expect(way.y / length).toBeCloseTo(down);
    }
  });

test("two keys together walk diagonally on the screen, no faster than one", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(60));

  expect(await distanceFromStart(page)).toBeCloseTo(2);
  const way = await wayOnScreen(page, START, await objectPosition(page));
  expect(way.x).toBeGreaterThan(5);
  expect(way.y).toBeLessThan(-5);
});

test("the isometric view shows 15 m of height, whatever the shape of the window", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  for (const { width, height } of [
    { width: 480, height: 300 },
    { width: 200, height: 300 },
    { width: 480, height: 150 },
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas")!;
          return { width: canvas.clientWidth, height: canvas.clientHeight };
        }),
      )
      .toEqual({ width, height });

    const meter = height / 15;
    // Across the view, 5 m along both axes of the ground are 7.07 m on the screen.
    const across = await wayOnScreen(page, START, { x: 5, y: 0, z: -5 });
    expect(Math.abs(across.x / meter - 7.07)).toBeLessThan(0.1);
    expect(across.y).toBeCloseTo(0);
    // Seen from 35.3° above, the same way into the depth looks 0.577 times as long, and heights 0.816 times.
    const away = await wayOnScreen(page, START, { x: -5, y: 0, z: -5 });
    expect(away.x).toBeCloseTo(0);
    expect(Math.abs(away.y / meter + 4.08)).toBeLessThan(0.1);
    const up = await wayOnScreen(page, START, { x: 0, y: 5, z: 0 });
    expect(up.x).toBeCloseTo(0);
    expect(Math.abs(up.y / meter + 4.08)).toBeLessThan(0.1);
  }
});

test("the camera follows the object, which stays in the middle of the screen", async ({
  page,
}) => {
  const onScreen = () =>
    page.evaluate(() => {
      const hook = window.testHook!;
      return hook.toScreen(hook.state.object);
    });
  await page.setViewportSize({ width: 480, height: 300 });
  await openApp(page, "/?paused");
  await page.evaluate(() => window.testHook!.advance(0));
  const start = await onScreen();
  expect(start.x).toBeCloseTo(240);
  expect(Math.abs(start.y - 150)).toBeLessThan(20);

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(180));
  expect(await distanceFromStart(page)).toBeCloseTo(6);
  const moved = await onScreen();
  expect(moved.x).toBeCloseTo(start.x);
  expect(moved.y).toBeCloseTo(start.y);
});

test("holding an arrow key moves the object until the key is released", async ({
  page,
}) => {
  await openApp(page);
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });

  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await objectPosition(page)).x)
    .toBeGreaterThan(0.5);
  await page.keyboard.up("ArrowRight");

  const released = await objectPosition(page);
  await page.waitForTimeout(200);
  expect(await objectPosition(page)).toEqual(released);
});

test("while paused, only the requested Simulation Steps are advanced", async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(() => window.testHook!.pause());
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });

  await page.evaluate(() => window.testHook!.advance(60));
  expect(await distanceFromStart(page)).toBeCloseTo(2);
});

test("opened with ?paused, the Simulation waits at its initial state", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });
});

test("pressing Space jumps and lands, and holding Space gives only one jump", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.keyboard.down("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await objectPosition(page)).y).toBeCloseTo(1.5, 2);

  await page.evaluate(() => window.testHook!.advance(18));
  expect((await objectPosition(page)).y).toBe(0);

  // Wait after landing so any keyboard auto-repeat events while Space is still held cannot re-trigger a jump.
  await page.waitForTimeout(600);
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await objectPosition(page)).y).toBe(0);
  await page.keyboard.up("Space");
});

test("a quick Space tap still counts, while shortcuts and blur drop unused presses", async ({
  page,
}) => {
  await openApp(page, "/?paused");

  // Shortcuts containing Space are ignored.
  await page.keyboard.down("Control");
  await page.keyboard.press("Space");
  await page.keyboard.up("Control");
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).y).toBe(0);

  // Losing focus drops an unused Space press.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).y).toBe(0);

  // A short tap before the next Simulation Step still counts, and only for the first step.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(36));
  expect((await objectPosition(page)).y).toBe(0);
  // If the request had been applied to later steps too, the object would still be airborne.
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).y).toBe(0);

  // Verify the tap actually jumps (peak at step 18) and continues across blur.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).y).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.testHook!.advance(17));
  expect((await objectPosition(page)).y).toBeCloseTo(1.5, 2);
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await objectPosition(page)).y).toBe(0);
});

test("pressing R resets position and jump once, ignoring shortcuts and blur", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(10));
  const before = await objectPosition(page);
  expect(before.x).toBeGreaterThan(0);
  expect(before.y).toBeGreaterThan(0);

  // Shortcuts containing R are ignored.
  for (const modifier of ["Control", "Meta", "Alt"]) {
    await page.keyboard.down(modifier);
    await page.keyboard.press("KeyR");
    await page.keyboard.up(modifier);
    await page.evaluate(() => window.testHook!.advance(1));
    expect((await objectPosition(page)).x).toBeGreaterThan(before.x);
  }

  // Losing focus drops an unused R press.
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).x).toBeGreaterThan(0);
  expect((await objectPosition(page)).y).toBeGreaterThan(0);

  // Hold movement and press R: the reset step returns to the center and ends the jump.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });

  // From the next step on, held movement resumes; auto-repeat while R stays held does not reset again.
  await page.evaluate(() => window.testHook!.advance(10));
  const resumed = await objectPosition(page);
  expect(resumed.x).toBeGreaterThan(0);
  expect(resumed.y).toBe(0);

  await page.waitForTimeout(600);
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await objectPosition(page)).x).toBeGreaterThan(resumed.x);

  await page.keyboard.up("KeyR");
  await page.keyboard.up("ArrowRight");
});

test("holding Shift with an arrow key runs until Shift is released, with both Shift keys and blur", async ({
  page,
}) => {
  await openApp(page, "/?paused");

  // Shift alone does not move the object.
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });

  // Holding ShiftLeft with ArrowRight runs at 5 m/s.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(2.5);

  // Releasing ShiftLeft while ArrowRight stays held returns to 2 m/s.
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(3.5);

  // ShiftRight also runs.
  await page.keyboard.down("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await distanceFromStart(page)).toBeCloseTo(4.75);

  // Holding both Shift keys and releasing one keeps running.
  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(2.25);

  // Releasing the other Shift key returns to normal speed.
  await page.keyboard.up("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(1.25);

  // Losing focus clears Shift as well as movement keys.
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(0.25);

  await page.keyboard.up("ArrowLeft");
});

/** Reads the RGBA bytes of the next drawn WebGL frame. */
async function readCanvasPixels(page: Page): Promise<number[]> {
  return page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        // WebGL pixels can only be read in the same frame, after the app has drawn it.
        requestAnimationFrame(() => {
          const canvas = document.querySelector("canvas")!;
          const copy = new OffscreenCanvas(canvas.width, canvas.height);
          const context = copy.getContext("2d")!;
          context.drawImage(canvas, 0, 0);
          const { data } = context.getImageData(0, 0, copy.width, copy.height);
          resolve(Array.from(data));
        });
      }),
  );
}

/** Counts conspicuous magenta placeholder pixels in an RGBA frame. */
function countMagentaPixels(pixels: readonly number[]): number {
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    if (r > 150 && b > 150 && g < 100) count++;
  }
  return count;
}

/** Counts pixels whose RGB values differ between two frames of the same size. */
function countDifferentPixels(
  first: readonly number[],
  second: readonly number[],
): number {
  let count = 0;
  for (let i = 0; i < first.length; i += 4) {
    if (
      first[i] !== second[i] ||
      first[i + 1] !== second[i + 1] ||
      first[i + 2] !== second[i + 2]
    ) {
      count++;
    }
  }
  return count;
}

test("shows a loading display until the model loads, then starts the Simulation", async ({
  page,
}) => {
  let releaseModel!: () => void;
  const modelPaused = new Promise<void>((resolve) => {
    releaseModel = resolve;
  });
  let modelRequested!: () => void;
  const sawModelRequest = new Promise<void>((resolve) => {
    modelRequested = resolve;
  });

  await page.route("**/*.glb", async (route) => {
    modelRequested();
    await modelPaused;
    await route.continue();
  });

  const modelResponse = page.waitForResponse(
    (response) => response.url().endsWith(".glb") && response.status() === 200,
  );
  await page.goto("/");
  await sawModelRequest;

  const loading = page.getByRole("status");
  await expect(loading).toBeVisible();
  expect(await page.evaluate(() => window.testHook?.ready)).toBe(false);

  // While assets are still loading, holding a key does not move the Simulation.
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await objectPosition(page)).toEqual(START);
  await page.keyboard.up("ArrowRight");

  releaseModel();
  await modelResponse;
  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(loading).toBeHidden();

  // The loaded model is drawn (not the magenta placeholder) and holds a still pose.
  const firstFrame = await readCanvasPixels(page);
  const secondFrame = await readCanvasPixels(page);
  expect(countMagentaPixels(firstFrame)).toBe(0);
  expect(countDifferentPixels(firstFrame, secondFrame)).toBe(0);

  // Once ready, the Simulation runs automatically with keyboard input.
  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await objectPosition(page)).x)
    .toBeGreaterThan(0.5);
  await page.keyboard.up("ArrowRight");

  // Jumping at the origin keeps the camera fixed, so pixel changes prove the model is drawn.
  await page.evaluate(() => window.testHook!.pause());
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));
  const groundFrame = await readCanvasPixels(page);
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  const airborneFrame = await readCanvasPixels(page);
  expect(countDifferentPixels(groundFrame, airborneFrame)).toBeGreaterThan(20);
});

test.describe("when the model fails to load", () => {
  test.use({ allowConsoleErrors: true });

  test("shows a conspicuous placeholder, logs an error, and still runs the game", async ({
    page,
    consoleErrors,
  }) => {
    await page.route("**/*.glb", (route) => route.abort());
    await openApp(page);
    await expect(page.getByRole("status")).toBeHidden();

    expect(
      consoleErrors.some((message) => /failed to load model/i.test(message)),
    ).toBe(true);
    expect(countMagentaPixels(await readCanvasPixels(page))).toBeGreaterThan(
      20,
    );

    await page.keyboard.down("ArrowRight");
    await expect
      .poll(async () => (await objectPosition(page)).x)
      .toBeGreaterThan(0.5);
    await page.keyboard.up("ArrowRight");
  });
});

test("the canvas is not blank", async ({ page }) => {
  await openApp(page);
  const pixels = await readCanvasPixels(page);
  const colors = new Set<number>();
  for (let i = 0; i < pixels.length; i += 4) {
    colors.add(
      ((pixels[i] ?? 0) << 16) |
        ((pixels[i + 1] ?? 0) << 8) |
        (pixels[i + 2] ?? 0),
    );
  }
  // An empty canvas, or one with only the background, has a single color.
  expect(colors.size).toBeGreaterThan(1);
});

test("the normal build does not contain the test hook", async ({
  page,
}, testInfo) => {
  const outDir = testInfo.outputPath("normal-build");
  await build({ logLevel: "error", build: { outDir } });
  const app = await serveBuild(outDir);
  try {
    await page.goto(app.url);
    await expect(page.getByRole("status")).toBeHidden();
    await expect(page.locator("canvas")).toBeVisible();
    expect(await page.evaluate(() => "testHook" in window)).toBe(false);
  } finally {
    await app.close();
  }
});

test("credits can be opened and closed from the game", async ({ page }) => {
  await openApp(page);

  const openButton = page.getByRole("button", { name: "Credits" });
  await expect(openButton).toBeVisible();
  await openButton.click();

  const dialog = page.getByRole("dialog", { name: "Credits" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/unofficial/i);
  await expect(dialog).toContainText("Martha Wells");
  await expect(dialog).toContainText(/publishers/i);
  await expect(dialog).toContainText("Apple");
  await expect(dialog).toContainText(/AI-generated/i);
  await expect(dialog).toContainText("Android");
  await expect(dialog).toContainText("Landing");
  await expect(dialog).toContainText("Station hum");

  const android = dialog.locator("article", { hasText: "Android" });
  await expect(android).toContainText("AI-generated with");
  await expect(android).toContainText("Meshy T2.5");
  await expect(android).toContainText("Model created with Meshy – CC BY 4.0");

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(openButton).toBeVisible();

  await openButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("opening and closing credits does not steer the object or leave a key stuck", async ({
  page,
}) => {
  await openApp(page, "/?paused");

  const openButton = page.getByRole("button", { name: "Credits" });
  const dialog = page.getByRole("dialog", { name: "Credits" });

  // Move away from the center so a stray reset or continued movement is noticeable.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  const beforeCredits = await objectPosition(page);
  expect(beforeCredits.x).toBeGreaterThan(0);

  // Opening credits while keys are held stops steering immediately.
  await openButton.click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await objectPosition(page)).toEqual(beforeCredits);
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("ShiftLeft");

  // Pressing movement, jump, run and reset keys while credits are open has no effect.
  await page.keyboard.press("Space");
  await page.keyboard.press("KeyR");
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("KeyW");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await objectPosition(page)).toEqual(beforeCredits);

  // Closing credits while a key was held leaves no key stuck.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.up("ArrowUp");
  await page.keyboard.up("KeyW");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await objectPosition(page)).toEqual(beforeCredits);

  // Afterwards, Space jumps in the game instead of reopening credits.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  await expect(dialog).toBeHidden();
  expect((await objectPosition(page)).y).toBeCloseTo(1.5, 2);
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await objectPosition(page)).y).toBe(0);

  // Opening and closing credits via keyboard Space does not jump either.
  await openButton.focus();
  await page.keyboard.press("Space");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await objectPosition(page)).y).toBe(0);

  const closeButton = dialog.getByRole("button", { name: "Close" });
  await closeButton.focus();
  await page.keyboard.press("Space");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await objectPosition(page)).y).toBe(0);
});

function readAllFiles(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

function copyTree(from: string, to: string) {
  for (const entry of readdirSync(from, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    const target = join(to, relative(from, source));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(source));
  }
}

function listFilePaths(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

test("normal build includes only imported assets and fails when an imported asset is missing", async ({
  page,
}, testInfo) => {
  const projectDir = mkdtempSync(join(tmpdir(), "k-bot-assets-build-"));
  const outDir = testInfo.outputPath("assets-build");
  let app: Awaited<ReturnType<typeof serveBuild>> | undefined;
  try {
    writeFileSync(join(projectDir, "index.html"), readFileSync("index.html"));
    writeFileSync(join(projectDir, "CREDITS.md"), readFileSync("CREDITS.md"));
    copyTree(resolvePath("src"), join(projectDir, "src"));
    copyTree(resolvePath("assets"), join(projectDir, "assets"));
    symlinkSync(resolvePath("node_modules"), join(projectDir, "node_modules"));

    // Add an unimported asset alongside the imported android model.
    const unusedDir = join(projectDir, "assets", "unused-crate");
    mkdirSync(unusedDir, { recursive: true });
    writeFileSync(join(unusedDir, "unused-crate.glb"), "unused-asset-bytes");

    await build({
      root: projectDir,
      configFile: false,
      logLevel: "silent",
      build: { outDir },
    });

    const emitted = listFilePaths(outDir);
    expect(emitted.some((file) => /android.*\.glb$/.test(file))).toBe(true);
    expect(emitted.some((file) => /landing.*\.mp3$/.test(file))).toBe(true);
    expect(emitted.some((file) => /station-hum.*\.mp3$/.test(file))).toBe(true);
    expect(emitted.some((file) => file.includes("unused-crate"))).toBe(false);
    expect(emitted.some((file) => file.endsWith("asset.json"))).toBe(false);
    expect(readAllFiles(outDir)).not.toContain("unused-asset-bytes");

    // The normal build serves and loads the bundled model without errors.
    app = await serveBuild(outDir);
    await page.goto(app.url);
    await expect(page.getByRole("status")).toBeHidden();
    expect(countMagentaPixels(await readCanvasPixels(page))).toBe(0);

    // Removing the imported asset file makes the build fail.
    rmSync(join(projectDir, "assets", "android", "android.glb"));
    await expect(
      build({
        root: projectDir,
        configFile: false,
        logLevel: "silent",
        build: { outDir: testInfo.outputPath("missing-asset-build") },
      }),
    ).rejects.toThrow();
  } finally {
    await app?.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
});

function copyImportedAssets(projectDir: string) {
  for (const file of [
    "assets/android/android.glb",
    "assets/landing/landing.mp3",
    "assets/station-hum/station-hum.mp3",
  ]) {
    const target = join(projectDir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(resolvePath(file)));
  }
}

test("credits show assets from asset.json without publishing prompts or settings", async ({
  page,
}, testInfo) => {
  const projectDir = mkdtempSync(join(tmpdir(), "k-bot-credits-"));
  const outDir = testInfo.outputPath("build-with-assets");
  let app: Awaited<ReturnType<typeof serveBuild>> | undefined;
  try {
    writeFileSync(join(projectDir, "index.html"), readFileSync("index.html"));
    copyTree(resolvePath("src"), join(projectDir, "src"));
    symlinkSync(resolvePath("node_modules"), join(projectDir, "node_modules"));

    const assets: Record<string, object> = {
      "supply-crate": {
        title: "Supply crate",
        kind: "model",
        origin: "generated",
        author: "octocat",
        licence: "CC BY-NC-SA 4.0",
        creditLine: "Model created with Meshy – CC BY 4.0",
        changes: "Repainted by hubot",
        steps: [
          {
            generator: "Meshy T2.5",
            model: "fal-ai/meshy/example",
            date: "2026-12-29",
            prompt: "SECRET_CRATE_PROMPT_TEXT",
            settings: { secretSettingKey: "SECRET_SETTING_VALUE" },
          },
        ],
      },
      "station-hum": {
        title: "Station hum",
        kind: "sound",
        origin: "handmade",
        author: "mona",
        licence: "CC BY-NC-SA 4.0",
      },
      "metal-door": {
        title: "<b>Metal</b> [door] *1*",
        kind: "sound",
        origin: "third-party",
        author: "octocat",
        licence: "CC BY 4.0",
        creditLine: "Metal door by Jo Doe",
        source: "https://example.com/door",
      },
    };
    for (const [name, data] of Object.entries(assets)) {
      const folder = join(projectDir, "assets", name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "asset.json"), JSON.stringify(data));
    }

    execFileSync(process.execPath, [resolvePath("scripts/assets/credits.ts")], {
      cwd: projectDir,
    });
    copyImportedAssets(projectDir);
    await build({
      root: projectDir,
      configFile: false,
      logLevel: "error",
      build: { outDir },
    });

    const published = readAllFiles(outDir);
    expect(published).not.toContain("SECRET_CRATE_PROMPT_TEXT");
    expect(published).not.toContain("secretSettingKey");
    expect(published).not.toContain("SECRET_SETTING_VALUE");

    app = await serveBuild(outDir);
    await page.goto(app.url);
    await expect(page.getByRole("status")).toBeHidden();
    await page.getByRole("button", { name: "Credits" }).click();

    const dialog = page.getByRole("dialog", { name: "Credits" });
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(/no assets/i);

    const crate = dialog.locator("article", { hasText: "Supply crate" });
    await expect(crate).toContainText("AI-generated with Meshy T2.5");
    await expect(crate).toContainText("Author");
    await expect(crate).toContainText("octocat");
    await expect(crate).toContainText("CC BY-NC-SA 4.0");
    await expect(crate).toContainText("Model created with Meshy – CC BY 4.0");
    await expect(crate).toContainText("Repainted by hubot");

    const hum = dialog.locator("article", { hasText: "Station hum" });
    await expect(hum).toContainText("handmade");
    await expect(hum).toContainText("mona");
    await expect(hum).toContainText("CC BY-NC-SA 4.0");

    const door = dialog.locator("article", {
      hasText: "<b>Metal</b> [door] *1*",
    });
    await expect(door.locator("b")).toHaveCount(0);
    await expect(door).toContainText("Added by");
    await expect(door).not.toContainText("Author");
    await expect(door).toContainText("CC BY 4.0");
    await expect(door).toContainText("Metal door by Jo Doe");
    await expect(
      door.getByRole("link", { name: "https://example.com/door" }),
    ).toHaveAttribute("href", "https://example.com/door");
  } finally {
    await app?.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test("sound stays off until the first key press or click, then the station hum loops evenly everywhere", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await startedSounds(page)).toEqual([]);

  // First click switches sound on and starts the looping station hum without a world position.
  await page.locator("canvas").click();
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // Further frames and clicks do not restart the hum.
  await page.evaluate(() => window.testHook!.advance(120));
  await page.locator("canvas").click();
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // A first key press also switches sound on.
  await openApp(page, "/?paused");
  expect(await startedSounds(page)).toEqual([]);
  await page.keyboard.press("ArrowRight");
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);
});

test("landing plays once per jump at its world position, even across multi-step frames, and not after reset", async ({
  page,
}) => {
  await openApp(page, "/?paused");

  // Jump while moving right: no landing sound while airborne.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // Finish the jump: landing plays once at the landing position.
  await page.evaluate(() => window.testHook!.advance(18));
  await page.keyboard.up("ArrowRight");
  const landedAt = await objectPosition(page);
  expect(landedAt.y).toBe(0);
  expect(Math.hypot(landedAt.x, landedAt.z)).toBeCloseTo(1.2);
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    { name: "landing", loop: false, position: landedAt },
  ]);

  // Further frames do not replay the landing event.
  await page.evaluate(() => window.testHook!.advance(20));
  expect(await startedSounds(page)).toHaveLength(2);

  // One frame covering the whole jump and more steps plays the landing once at its step-36 position.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(50));
  await page.keyboard.up("ArrowRight");
  const afterWalk = await objectPosition(page);
  const soundsAfterMultiStep = await startedSounds(page);
  expect(soundsAfterMultiStep).toHaveLength(3);
  const secondLanding = soundsAfterMultiStep[2]!;
  expect(secondLanding.name).toBe("landing");
  expect(secondLanding.loop).toBe(false);
  expect(secondLanding.position?.y).toBe(0);
  expect(
    Math.hypot(
      secondLanding.position!.x - landedAt.x,
      secondLanding.position!.z - landedAt.z,
    ),
  ).toBeCloseTo(1.2);
  expect(
    Math.hypot(afterWalk.x - landedAt.x, afterWalk.z - landedAt.z),
  ).toBeGreaterThan(1.5);

  // Resetting mid-jump produces no landing sound.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(10));
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(40));
  expect(await startedSounds(page)).toHaveLength(3);
});

test("sound and jumping work in a browser without AudioParams on the listener, such as Firefox", async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const name of [
      "positionX",
      "positionY",
      "positionZ",
      "forwardX",
      "forwardY",
      "forwardZ",
      "upX",
      "upY",
      "upZ",
    ])
      Reflect.deleteProperty(AudioListener.prototype, name);
  });
  await openApp(page, "/?paused");
  expect(
    await page.evaluate(() => "positionX" in AudioListener.prototype),
  ).toBe(false);

  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(36));

  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    { name: "landing", loop: false, position: START },
  ]);
});

test("M mutes and unmutes sound, ignoring repeat, shortcuts, and credits dialog", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  expect(await isMuted(page)).toBe(false);

  // Pressing M mutes immediately (and switches sound on if it is the first key press).
  await page.keyboard.down("KeyM");
  expect(await isMuted(page)).toBe(true);
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // Holding M does not flip mute back on auto-repeat.
  await page.waitForTimeout(600);
  expect(await isMuted(page)).toBe(true);
  await page.keyboard.up("KeyM");

  // Pressing M again unmutes.
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(false);

  // Modifier shortcuts containing M are ignored.
  for (const modifier of ["Control", "Meta", "Alt"]) {
    await page.keyboard.down(modifier);
    await page.keyboard.press("KeyM");
    await page.keyboard.up(modifier);
    expect(await isMuted(page)).toBe(false);
  }

  // Pressing M while the Credits dialog is open does not toggle mute.
  await page.getByRole("button", { name: "Credits" }).click();
  const dialog = page.getByRole("dialog", { name: "Credits" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(false);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // After closing Credits, M toggles mute again without affecting Simulation state.
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(true);
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await objectPosition(page)).toEqual(START);
});

test("loading display waits until sounds finish loading", async ({ page }) => {
  let releaseSound!: () => void;
  const soundPaused = new Promise<void>((resolve) => {
    releaseSound = resolve;
  });
  let soundRequested!: () => void;
  const sawSoundRequest = new Promise<void>((resolve) => {
    soundRequested = resolve;
  });

  await page.route("**/station-hum*.mp3", async (route) => {
    soundRequested();
    await soundPaused;
    await route.continue();
  });

  await page.goto("/");
  await sawSoundRequest;

  const loading = page.getByRole("status");
  await expect(loading).toBeVisible();
  expect(await page.evaluate(() => window.testHook?.ready)).toBe(false);

  releaseSound();
  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(loading).toBeHidden();
});

test.describe("when a sound fails to load", () => {
  test.use({ allowConsoleErrors: true });

  test("a missing landing sound stays silent with a console error while the hum and game work", async ({
    page,
    consoleErrors,
  }) => {
    await page.route("**/landing*.mp3", (route) => route.abort());
    await openApp(page, "/?paused");
    await expect(page.getByRole("status")).toBeHidden();

    expect(
      consoleErrors.some((message) =>
        /failed to load sound "landing"/i.test(message),
      ),
    ).toBe(true);

    await page.keyboard.press("Space");
    await page.evaluate(() => window.testHook!.advance(36));
    expect(await startedSounds(page)).toEqual([
      { name: "station-hum", loop: true },
    ]);
  });

  test("a missing station hum stays silent with a console error while landing and game work", async ({
    page,
    consoleErrors,
  }) => {
    await page.route("**/station-hum*.mp3", (route) => route.abort());
    await openApp(page, "/?paused");
    await expect(page.getByRole("status")).toBeHidden();

    expect(
      consoleErrors.some((message) =>
        /failed to load sound "station-hum"/i.test(message),
      ),
    ).toBe(true);

    await page.keyboard.press("Space");
    await page.evaluate(() => window.testHook!.advance(36));
    expect(await startedSounds(page)).toEqual([
      { name: "landing", loop: false, position: START },
    ]);
  });
});

test("plays walk and run clips when moving, holds still when standing, and keeps or resets facing", async ({
  page,
}) => {
  const facing = () => page.evaluate(() => window.testHook!.state.facing);

  await openApp(page, "/?paused");
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual({ x: 0, z: 1 });

  // Walking plays "walk" and faces the movement direction.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");
  const walkedFacing = await facing();
  expect(walkedFacing.x).toBeCloseTo(Math.SQRT1_2);
  expect(walkedFacing.z).toBeCloseTo(-Math.SQRT1_2);

  // Holding Shift switches to "run".
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("run");

  // Releasing Shift returns to "walk".
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");

  // Stopping returns to no clip (android has no idle clip) and keeps facing.
  await page.keyboard.up("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual(walkedFacing);

  // Reset restores the first facing direction and standing state.
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual({ x: 0, z: 1 });
});

test("walking animates the figure, stopping restores a still pose, and turning changes its facing", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  const startFacingZ = await readCanvasPixels(page);

  // Walk right and back left to return to the origin while still mid-walk.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(10));
  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await objectPosition(page)).toEqual({
    x: expect.closeTo(0, 5),
    y: 0,
    z: expect.closeTo(0, 5),
  });
  expect(await playingClip(page)).toBe("walk");
  const walkingLeftAtOrigin = await readCanvasPixels(page);

  // Releasing movement keeps the same position and facing, and restores the still rest pose.
  await page.keyboard.up("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await playingClip(page)).toBeNull();
  const standingLeftAtOrigin = await readCanvasPixels(page);

  expect(
    countDifferentPixels(walkingLeftAtOrigin, standingLeftAtOrigin),
  ).toBeGreaterThan(20);
  expect(
    countDifferentPixels(startFacingZ, standingLeftAtOrigin),
  ).toBeGreaterThan(20);
});

test("animations freeze while paused and the same Simulation Step gives the same picture", async ({
  page,
}) => {
  await openApp(page, "/?paused");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");
  const pausedFirst = await readCanvasPixels(page);

  // While paused, real time passing must not advance the animation.
  await page.waitForTimeout(250);
  const pausedSecond = await readCanvasPixels(page);
  expect(countDifferentPixels(pausedFirst, pausedSecond)).toBe(0);

  // Resetting and stepping one Simulation Step at a time reaches the exact same picture.
  await page.keyboard.up("ArrowRight");
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => {
    for (let i = 0; i < 15; i++) window.testHook!.advance(1);
  });
  await page.keyboard.up("ArrowRight");
  const stepByStep = await readCanvasPixels(page);
  expect(countDifferentPixels(pausedFirst, stepByStep)).toBe(0);
});

test("playback speed follows movement speed along the ground edge", async ({
  page,
}) => {
  await openApp(page, "/?paused");

  // Walk straight along +X (ArrowDown + ArrowRight) to the edge at x = 10.
  async function reachRightEdge() {
    await page.keyboard.down("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.evaluate(() => window.testHook!.advance(305));
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("ArrowRight");
    expect(await objectPosition(page)).toEqual({ x: 10, y: 0, z: 0 });
  }

  await reachRightEdge();

  // Pushing straight into the edge stops movement so the feet do not slide in place.
  await page.keyboard.down("ArrowDown");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(1));
  await page.keyboard.up("ArrowDown");
  await page.keyboard.up("ArrowRight");
  expect(await playingClip(page)).toBeNull();

  // 27 steps straight -Z then 27 steps straight +Z: 54 steps at 2 m/s (1.8 m).
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowUp");
  await page.keyboard.up("ArrowRight");

  await page.keyboard.down("ArrowDown");
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowDown");
  await page.keyboard.up("ArrowLeft");
  expect(await playingClip(page)).toBe("walk");
  expect(await objectPosition(page)).toEqual({
    x: 10,
    y: 0,
    z: expect.closeTo(0, 5),
  });
  const fullSpeedFrame = await readCanvasPixels(page);

  // Reset, return to the exact same edge position, and slide diagonally along the edge at ~1.41 m/s for 54 steps.
  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));
  await reachRightEdge();

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowRight");

  await page.keyboard.down("ArrowDown");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowDown");
  expect(await playingClip(page)).toBe("walk");
  expect(await objectPosition(page)).toEqual({
    x: 10,
    y: 0,
    z: expect.closeTo(0, 5),
  });
  const reducedSpeedFrame = await readCanvasPixels(page);

  // Same position, facing, clip and step count, but slower movement advanced less of the walk cycle.
  expect(
    countDifferentPixels(fullSpeedFrame, reducedSpeedFrame),
  ).toBeGreaterThan(20);
});

/** Builds a minimal GLB with one tall colored triangle animated by an "idle" clip only. */
async function createIdleOnlyModelGlb(): Promise<Buffer> {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = document
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([-0.4, 0, 0, 0.4, 0, 0, 0, 2, 0]))
    .setBuffer(buffer);
  const material = document
    .createMaterial()
    .setBaseColorFactor([0.2, 0.8, 0.9, 1])
    .setDoubleSided(true);
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", positions)
    .setMaterial(material);
  const mesh = document.createMesh("IdleMesh").addPrimitive(primitive);
  const node = document.createNode("Body").setMesh(mesh);
  document.createScene().addChild(node);

  const input = document
    .createAccessor()
    .setType("SCALAR")
    .setArray(new Float32Array([0, 0.5, 1]))
    .setBuffer(buffer);
  const halfTurn = Math.SQRT1_2;
  const output = document
    .createAccessor()
    .setType("VEC4")
    .setArray(
      new Float32Array([0, 0, 0, 1, halfTurn, 0, 0, halfTurn, 0, 0, 0, 1]),
    )
    .setBuffer(buffer);
  const sampler = document
    .createAnimationSampler()
    .setInput(input)
    .setOutput(output);
  const channel = document
    .createAnimationChannel()
    .setTargetNode(node)
    .setTargetPath("rotation")
    .setSampler(sampler);
  document.createAnimation("idle").addSampler(sampler).addChannel(channel);

  return Buffer.from(await new NodeIO().writeBinary(document));
}

test("plays an idle clip on game time when present, and holds still when a movement clip is missing", async ({
  page,
}) => {
  const idleOnlyGlb = await createIdleOnlyModelGlb();
  await page.route("**/*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: idleOnlyGlb,
    }),
  );

  await openApp(page, "/?paused");
  expect(await playingClip(page)).toBe("idle");
  const idleStart = await readCanvasPixels(page);

  // While paused, the idle clip freezes.
  await page.waitForTimeout(250);
  expect(countDifferentPixels(idleStart, await readCanvasPixels(page))).toBe(0);

  // Advancing 30 Simulation Steps (0.5 s) animates the idle clip.
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await playingClip(page)).toBe("idle");
  const idleMid = await readCanvasPixels(page);
  expect(countDifferentPixels(idleStart, idleMid)).toBeGreaterThan(20);

  // Walking and running without matching clips report no clip and hold a still pose.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await playingClip(page)).toBeNull();

  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await playingClip(page)).toBeNull();
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.up("ArrowRight");
});
