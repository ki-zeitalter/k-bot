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
import { copyReadyMadeDefinitions } from "../src/object-definitions/index.ts";
import type { Position } from "../src/simulation/index.ts";
import { collectConsoleErrors } from "./console-errors.ts";
import { serveBuild, TEST_BUILD } from "./serve.ts";

const DEFAULT_MISSION_TITLE = "Station yard";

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

const androidPosition = (page: Page) =>
  page.evaluate(() => window.testHook!.state!.android.position);

const startedSounds = (page: Page) =>
  page.evaluate(() => window.testHook!.startedSounds);

const activeSounds = (page: Page) =>
  page.evaluate(() => window.testHook!.activeSounds);

const isMuted = (page: Page) => page.evaluate(() => window.testHook!.muted);

const playingClip = (page: Page) => page.evaluate(() => window.testHook!.clip);

async function openMission(
  page: Page,
  path = "/",
  options: { mission?: unknown; seed?: number } = {},
) {
  await page.goto(path);
  await page.waitForFunction(() => Boolean(window.testHook));
  await page.evaluate(
    async ({ mission, seed }) => {
      await window.testHook!.startMission(
        mission,
        seed !== undefined ? { seed } : undefined,
      );
    },
    {
      mission: options.mission ?? DEFAULT_MISSION_TITLE,
      seed: options.seed ?? 1,
    },
  );
  await page.waitForFunction(() => window.testHook?.ready === true);
}

/** Clicks Restart and waits until the new run has started. */
async function restart(page: Page) {
  await page.getByRole("button", { name: "Restart" }).click();
  await page.waitForFunction(() => window.testHook?.ready === true);
}

/** Asserts that the current run has a numeric seed logged in the runner log, and returns it. */
async function expectLoggedSeed(page: Page): Promise<number> {
  const seed = await page.evaluate(() => window.testHook!.seed);
  expect(typeof seed).toBe("number");
  expect(
    await page.evaluate(
      (value) =>
        window.testHook!.log.some((entry) =>
          entry.text.includes(String(value)),
        ),
      seed,
    ),
  ).toBe(true);
  return seed!;
}

const START = { x: 0, y: 0, z: 0 };

/** How far the android is from the origin, in meters along the ground. */
async function distanceFromStart(page: Page) {
  const { x, z } = await androidPosition(page);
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

function makeCustomMission(overrides: Record<string, unknown> = {}) {
  return {
    formatVersion: 1,
    id: "22222222-2222-4222-8222-222222222222",
    title: "Custom test",
    description: "Custom mission for browser tests.",
    goal: "Check placement and rendering.",
    author: "tester",
    bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
    light: {
      surroundings: { color: "#5f7f9f", strength: 0.5 },
      main: {
        direction: { x: 12, y: -20, z: -6 },
        color: "#8fb4e0",
        strength: 0.9,
      },
    },
    floor: { type: "metal-plate", tiles: [] },
    definitions: {},
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
    ],
    ...overrides,
  };
}

/** Reads the RGBA bytes of the next drawn WebGL frame. */
async function readCanvasPixels(
  page: Page,
): Promise<{ width: number; height: number; data: Uint8Array }> {
  const { width, height, base64 } = await page.evaluate(
    () =>
      new Promise<{ width: number; height: number; base64: string }>(
        (resolve) => {
          // WebGL pixels can only be read in the same frame, after the app has drawn it.
          requestAnimationFrame(() => {
            const canvas = document.querySelector("canvas")!;
            const copy = new OffscreenCanvas(canvas.width, canvas.height);
            const context = copy.getContext("2d")!;
            context.drawImage(canvas, 0, 0);
            const { data } = context.getImageData(
              0,
              0,
              copy.width,
              copy.height,
            );
            // As an array of numbers, a 640x480 picture takes Playwright about a second to hand over.
            let binary = "";
            for (let i = 0; i < data.length; i += 0x8000) {
              binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
            }
            resolve({
              width: copy.width,
              height: copy.height,
              base64: btoa(binary),
            });
          });
        },
      ),
  );
  return { width, height, data: Buffer.from(base64, "base64") };
}

/** Counts conspicuous magenta placeholder pixels in an RGBA frame. */
function countMagentaPixels(pixels: ArrayLike<number>): number {
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    if (r > 150 && b > 150 && g < 100) count++;
  }
  return count;
}

function isCyanPixel(data: ArrayLike<number>, index: number): boolean {
  const r = data[index] ?? 0;
  const g = data[index + 1] ?? 0;
  const b = data[index + 2] ?? 0;
  return g > 150 && b > 150 && g - r > 50 && b - r > 50;
}

/** Counts bright cyan pixels within a small square around a CSS-pixel screen position. */
function countCyanNear(
  frame: { width: number; height: number; data: ArrayLike<number> },
  point: { x: number; y: number },
  dpr: number,
  radius = 8,
): number {
  const cx = Math.round(point.x * dpr);
  const cy = Math.round(point.y * dpr);
  const minX = Math.max(0, cx - radius);
  const maxX = Math.min(frame.width - 1, cx + radius);
  const minY = Math.max(0, cy - radius);
  const maxY = Math.min(frame.height - 1, cy + radius);
  let count = 0;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      if (isCyanPixel(frame.data, (py * frame.width + px) * 4)) count++;
    }
  }
  return count;
}

/** Middle of the cyan pixels around a point, in pixels of the frame. */
function middleOfCyan(
  frame: { width: number; height: number; data: ArrayLike<number> },
  point: { x: number; y: number },
  radius: number,
): { x: number; y: number } {
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      if (Math.hypot(x - point.x, y - point.y) > radius) continue;
      if (!isCyanPixel(frame.data, (y * frame.width + x) * 4)) continue;
      count++;
      sumX += x;
      sumY += y;
    }
  }
  expect(count).toBeGreaterThan(20);
  return { x: sumX / count, y: sumY / count };
}

/** Counts pixels whose RGB values differ between two frames of the same size. */
function countDifferentPixels(
  first: ArrayLike<number>,
  second: ArrayLike<number>,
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

test("starts with the Mission list, plays a Mission, restarts and goes back without reloading, and R does nothing", async ({
  page,
}) => {
  await page.goto("/?paused");
  await page.evaluate(() => {
    document.documentElement.dataset["pageMarker"] = "same-page";
  });

  const list = page.getByRole("list", { name: "Missions" });
  await expect(list).toBeVisible();
  const missionButton = list.getByRole("button", {
    name: /Station yard/i,
  });
  await expect(missionButton).toBeVisible();
  await expect(missionButton).toContainText(/supply crates/i);

  // Choose the Mission from the list.
  await missionButton.click();
  await page.waitForFunction(() => window.testHook?.ready === true);
  const firstSeed = await expectLoggedSeed(page);
  await expect(list).toBeHidden();
  await expect(page.locator("canvas")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Station yard" }),
  ).toBeVisible();
  await expect(
    page.getByText("Explore the station yard with the android."),
  ).toBeVisible();

  // Move and jump, then press R: R must do nothing.
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(10));
  const beforeR = await androidPosition(page);
  expect(beforeR.x).toBeGreaterThan(0);
  expect(beforeR.y).toBeGreaterThan(0);

  await page.keyboard.press("KeyR");
  await page.evaluate(() => window.testHook!.advance(1));
  const afterR = await androidPosition(page);
  expect(afterR.x).toBeGreaterThan(beforeR.x);
  expect(afterR.y).toBeGreaterThan(0);
  await page.keyboard.up("ArrowRight");

  // Click Restart: resets state cleanly without reloading the page, with a new logged seed.
  await restart(page);
  const restartedSeed = await expectLoggedSeed(page);
  expect(restartedSeed).not.toBe(firstSeed);
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await androidPosition(page)).toEqual(START);
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(0);

  // The ended jump does not resume, and Space afterwards jumps instead of clicking Restart.
  await page.evaluate(() => window.testHook!.advance(5));
  expect(await androidPosition(page)).toEqual(START);
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await androidPosition(page)).y).toBeCloseTo(1.5, 2);

  // Click Back to the list: returns without reloading the page.
  await page.getByRole("button", { name: "Back to the list" }).click();
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  await expect(list).toBeVisible();
  await expect(page.locator("canvas")).toBeHidden();
  expect(await page.evaluate(() => window.testHook!.ready)).toBe(false);
  expect(await page.evaluate(() => window.testHook!.view)).toBe("list");

  // Choosing the Mission again starts cleanly from step 0 with a new logged seed.
  await missionButton.click();
  await page.waitForFunction(() => window.testHook?.ready === true);
  const thirdSeed = await expectLoggedSeed(page);
  expect(thirdSeed).not.toBe(restartedSeed);
  expect(await androidPosition(page)).toEqual(START);
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(0);
});

test("test hook chooses a Mission and its start value", async ({ page }) => {
  await openMission(page, "/?paused", {
    mission: DEFAULT_MISSION_TITLE,
    seed: 4242,
  });
  expect(await page.evaluate(() => window.testHook!.seed)).toBe(4242);
  const logTexts = await page.evaluate(() =>
    window.testHook!.log.map((entry) => entry.text),
  );
  expect(logTexts.some((text) => text.includes("4242"))).toBe(true);
});

/** Builds a bright cyan cross-shaped pointer extending along +Z from z = 0.2 to z = 1.6. */
async function createPointerGlb(): Promise<Buffer> {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = document
    .createAccessor()
    .setType("VEC3")
    .setArray(
      new Float32Array([
        // Vertical fin along +Z (in YZ plane)
        0, 0.2, 0.2, 0, 1.4, 0.2, 0, 1.4, 1.6, 0, 0.2, 0.2, 0, 1.4, 1.6, 0, 0.2,
        1.6,
        // Horizontal plate along +Z (at y = 0.8) so it is wide from the isometric angle
        -0.4,
        0.8, 0.2, 0.4, 0.8, 0.2, 0.4, 0.8, 1.6, -0.4, 0.8, 0.2, 0.4, 0.8, 1.6,
        -0.4, 0.8, 1.6,
      ]),
    )
    .setBuffer(buffer);
  const material = document
    .createMaterial()
    .setBaseColorFactor([0, 0.9, 1, 1])
    .setEmissiveFactor([0, 0.85, 0.85])
    .setDoubleSided(true);
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", positions)
    .setMaterial(material);
  const mesh = document.createMesh("PointerMesh").addPrimitive(primitive);
  const node = document.createNode("Pointer").setMesh(mesh);
  document.createScene().addChild(node);
  return Buffer.from(await new NodeIO().writeBinary(document));
}

function missionForRotation(objectRotation: number) {
  return makeCustomMission({
    definitions: {
      "two-part": {
        name: "Two-part marker",
        parts: {
          front: {
            position: { x: 0, y: 0, z: 2.5 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
          turned: {
            position: { x: 0, y: 0, z: -2.5 },
            rotation: 90,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        visible: false,
      },
      {
        id: "marker-1",
        definition: "two-part",
        position: { x: 0, y: 0, z: 0 },
        rotation: objectRotation,
      },
    ],
  });
}

test("an object with several Parts appears at the right place and angle (0 faces +Z, 90 faces +X, Parts relative to object)", async ({
  page,
}) => {
  const pointerGlb = await createPointerGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: pointerGlb,
    }),
  );

  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  // Rotation 0: object +Z faces world +Z.
  // - front part at (0, 0, 2.5), rot 0 -> fin extends to z = 2.5..4.1 (center at (0, 0.8, 3.4)).
  // - turned part at (0, 0, -2.5), rot 90 -> fin extends along +X to x = 0..1.6 (center at (0.9, 0.8, -2.5)).
  await openMission(page, "/?paused", { mission: missionForRotation(0) });
  const frame0 = await readCanvasPixels(page);
  const frontAt0 = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0, y: 0.8, z: 3.4 }),
  );
  const turnedAt0 = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0.9, y: 0.8, z: -2.5 }),
  );
  const emptyAt0 = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 3.4, y: 0.8, z: 0 }),
  );
  expect(countCyanNear(frame0, frontAt0, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(frame0, turnedAt0, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(frame0, emptyAt0, dpr)).toBe(0);

  // Rotation 90: object +Z faces world +X.
  // - front part at local (0, 0, 2.5) -> world (2.5, 0, 0), facing +X -> fin at (3.4, 0.8, 0).
  // - turned part at local (0, 0, -2.5) -> world (-2.5, 0, 0), facing 90 + 90 = 180 (-Z) -> fin at (-2.5, 0.8, -0.9).
  await page.evaluate(async (mission) => {
    await window.testHook!.startMission(mission, { seed: 1 });
  }, missionForRotation(90));
  const frame90 = await readCanvasPixels(page);
  const frontAt90 = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 3.4, y: 0.8, z: 0 }),
  );
  const turnedAt90 = await page.evaluate(() =>
    window.testHook!.toScreen({ x: -2.5, y: 0.8, z: -0.9 }),
  );
  const oldFrontSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0, y: 0.8, z: 3.4 }),
  );
  expect(countCyanNear(frame90, frontAt90, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(frame90, turnedAt90, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(frame90, oldFrontSpot, dpr)).toBe(0);
});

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
      await openMission(page, "/?paused");
      await page.keyboard.down(key);
      await page.evaluate(() => window.testHook!.advance(60));
      await page.keyboard.up(key);

      expect(await distanceFromStart(page)).toBeCloseTo(2);
      const way = await wayOnScreen(page, START, await androidPosition(page));
      const length = Math.hypot(way.x, way.y);
      expect(length).toBeGreaterThan(5);
      expect(way.x / length).toBeCloseTo(right);
      expect(way.y / length).toBeCloseTo(down);
    }
  });

test("two keys together walk diagonally on the screen, no faster than one", async ({
  page,
}) => {
  await openMission(page, "/?paused");
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(60));

  expect(await distanceFromStart(page)).toBeCloseTo(2);
  const way = await wayOnScreen(page, START, await androidPosition(page));
  expect(way.x).toBeGreaterThan(5);
  expect(way.y).toBeLessThan(-5);
});

test("the isometric view shows 15 m of height, whatever the shape of the window", async ({
  page,
}) => {
  await openMission(page, "/?paused");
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
    const across = await wayOnScreen(page, START, { x: 5, y: 0, z: -5 });
    expect(Math.abs(across.x / meter - 7.07)).toBeLessThan(0.1);
    expect(across.y).toBeCloseTo(0);
    const away = await wayOnScreen(page, START, { x: -5, y: 0, z: -5 });
    expect(away.x).toBeCloseTo(0);
    expect(Math.abs(away.y / meter + 4.08)).toBeLessThan(0.1);
    const up = await wayOnScreen(page, START, { x: 0, y: 5, z: 0 });
    expect(up.x).toBeCloseTo(0);
    expect(Math.abs(up.y / meter + 4.08)).toBeLessThan(0.1);
  }
});

test("the camera follows the android, which stays in the middle of the screen", async ({
  page,
}) => {
  const onScreen = () =>
    page.evaluate(() => {
      const hook = window.testHook!;
      return hook.toScreen(hook.state!.android.position);
    });
  await page.setViewportSize({ width: 480, height: 300 });
  await openMission(page, "/?paused");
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

test("holding an arrow key moves the android until the key is released", async ({
  page,
}) => {
  await openMission(page);
  expect(await androidPosition(page)).toEqual(START);

  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await androidPosition(page)).x)
    .toBeGreaterThan(0.5);
  await page.keyboard.up("ArrowRight");

  const released = await androidPosition(page);
  await page.waitForTimeout(200);
  expect(await androidPosition(page)).toEqual(released);
});

test("while paused, only the requested Simulation Steps are advanced", async ({
  page,
}) => {
  await openMission(page);
  await page.evaluate(() => window.testHook!.pause());
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await androidPosition(page)).toEqual(START);

  await page.evaluate(() => window.testHook!.advance(60));
  expect(await distanceFromStart(page)).toBeCloseTo(2);
});

test("opened with ?paused, the Simulation waits at its initial state", async ({
  page,
}) => {
  await openMission(page, "/?paused");
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await androidPosition(page)).toEqual(START);
});

test("pressing Space jumps and lands, and holding Space gives only one jump", async ({
  page,
}) => {
  await openMission(page, "/?paused");
  await page.keyboard.down("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await androidPosition(page)).y).toBeCloseTo(1.5, 2);

  await page.evaluate(() => window.testHook!.advance(18));
  expect((await androidPosition(page)).y).toBe(0);

  await page.waitForTimeout(600);
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await androidPosition(page)).y).toBe(0);
  await page.keyboard.up("Space");
});

test("a quick Space tap still counts, while shortcuts and blur drop unused presses", async ({
  page,
}) => {
  await openMission(page, "/?paused");

  await page.keyboard.down("Control");
  await page.keyboard.press("Space");
  await page.keyboard.up("Control");
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await androidPosition(page)).y).toBe(0);

  await page.keyboard.press("Space");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await androidPosition(page)).y).toBe(0);

  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(36));
  expect((await androidPosition(page)).y).toBe(0);
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await androidPosition(page)).y).toBe(0);

  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(1));
  expect((await androidPosition(page)).y).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.testHook!.advance(17));
  expect((await androidPosition(page)).y).toBeCloseTo(1.5, 2);
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await androidPosition(page)).y).toBe(0);
});

test("holding Shift with an arrow key runs until Shift is released, with both Shift keys and blur", async ({
  page,
}) => {
  await openMission(page, "/?paused");

  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await androidPosition(page)).toEqual(START);

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(2.5);

  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(3.5);

  await page.keyboard.down("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await distanceFromStart(page)).toBeCloseTo(4.75);

  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(2.25);

  await page.keyboard.up("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(1.25);

  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await distanceFromStart(page)).toBeCloseTo(0.25);

  await page.keyboard.up("ArrowLeft");
});

test("shows a loading display until the models load, then starts the Simulation", async ({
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

  await page.route("**/android*.glb", async (route) => {
    modelRequested();
    await modelPaused;
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("list", { name: "Missions" })
    .getByRole("button", { name: /Station yard/i })
    .click();
  await sawModelRequest;

  const loading = page.getByRole("status");
  await expect(loading).toBeVisible();
  expect(await page.evaluate(() => window.testHook?.ready)).toBe(false);

  // While assets are still loading, holding a key does not move the Simulation.
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  await page.keyboard.up("ArrowRight");

  releaseModel();
  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(loading).toBeHidden();
  expect(await androidPosition(page)).toEqual(START);

  // The loaded models are drawn (not the magenta placeholder) and hold a still pose.
  const firstFrame = await readCanvasPixels(page);
  const secondFrame = await readCanvasPixels(page);
  expect(countMagentaPixels(firstFrame.data)).toBe(0);
  expect(countDifferentPixels(firstFrame.data, secondFrame.data)).toBe(0);

  // Once ready, the Simulation runs automatically with keyboard input.
  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await androidPosition(page)).x)
    .toBeGreaterThan(0.5);
  await page.keyboard.up("ArrowRight");

  // Restarting returns to origin; jumping changes pixels, proving the model is drawn.
  await page.evaluate(() => window.testHook!.pause());
  await restart(page);
  const groundFrame = await readCanvasPixels(page);
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  const airborneFrame = await readCanvasPixels(page);
  expect(
    countDifferentPixels(groundFrame.data, airborneFrame.data),
  ).toBeGreaterThan(20);
});

test.describe("when a model fails to load or is missing", () => {
  test.use({ allowConsoleErrors: true });

  test("shows a conspicuous placeholder, logs an error, and still runs the game", async ({
    page,
    consoleErrors,
  }) => {
    await page.route("**/android*.glb", (route) => route.abort());
    await openMission(page);
    await expect(page.getByRole("status")).toBeHidden();

    expect(
      consoleErrors.some((message) => /failed to load model/i.test(message)),
    ).toBe(true);
    expect(
      countMagentaPixels((await readCanvasPixels(page)).data),
    ).toBeGreaterThan(20);

    await page.keyboard.down("ArrowRight");
    await expect
      .poll(async () => (await androidPosition(page)).x)
      .toBeGreaterThan(0.5);
    await page.keyboard.up("ArrowRight");
  });

  test("a Mission referencing an unknown model Asset shows the placeholder and logs it", async ({
    page,
    consoleErrors,
  }) => {
    const missionWithMissingModel = makeCustomMission({
      definitions: {
        mystery: {
          name: "Mystery",
          parts: {
            body: {
              position: { x: 0, y: 0, z: 0 },
              rotation: 0,
              model: "no-such-model",
              shapes: [],
              blocks: false,
              blocksView: false,
              walkable: false,
              routesLeadThrough: false,
              floorType: null,
              light: null,
            },
          },
          builtIn: {},
          properties: {},
          actions: {},
          code: [],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 0 },
        },
        {
          id: "mystery-1",
          definition: "mystery",
          position: { x: 2, y: 0, z: 0 },
        },
      ],
    });

    await openMission(page, "/?paused", { mission: missionWithMissingModel });
    expect(
      consoleErrors.some((message) => /no-such-model/i.test(message)),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        window.testHook!.log.some((entry) =>
          entry.text.includes("no-such-model"),
        ),
      ),
    ).toBe(true);
    expect(
      countMagentaPixels((await readCanvasPixels(page)).data),
    ).toBeGreaterThan(20);
  });

  test("a lit Part with a missing model keeps its magenta placeholder when its PartLight turns on and off", async ({
    page,
    consoleErrors,
  }) => {
    const litMissingMission = makeCustomMission({
      definitions: {
        mysteryLamp: {
          name: "Mystery Lamp",
          parts: {
            body: {
              position: { x: 0, y: 0, z: 0 },
              rotation: 0,
              model: "no-such-lamp-model",
              shapes: [],
              blocks: false,
              blocksView: false,
              walkable: false,
              routesLeadThrough: false,
              floorType: null,
              light: null,
            },
          },
          builtIn: {},
          properties: {},
          actions: {},
          code: [
            "on(MISSION_STARTED, async () => {",
            '  self.parts.body.light = { color: "#00ff22", strength: 1.5, range: 8, flashing: false };',
            "  await wait(0.1);",
            "  self.parts.body.light = null;",
            "});",
          ],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 3 },
          visible: false,
        },
        {
          id: "lamp-1",
          definition: "mysteryLamp",
          position: { x: 0, y: 0, z: 0 },
        },
      ],
    });

    await openMission(page, "/?paused", { mission: litMissingMission });
    expect(
      consoleErrors.some((message) => /no-such-lamp-model/i.test(message)),
    ).toBe(true);
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    const floorSpot = await page.evaluate(() =>
      window.testHook!.toScreen({ x: 1.5, y: 0, z: 0 }),
    );
    const readLampLight = () =>
      page.evaluate(
        () =>
          window.testHook!.state!.objects.find((o) => o.id === "lamp-1")!.parts[
            "body"
          ]!.light,
      );

    // Step 0 (light null): magenta placeholder is visible and surrounding floor is unlit.
    expect(await readLampLight()).toBeNull();
    const offStartFrame = await readCanvasPixels(page);
    const offFloorRgb = averageRgbNear(offStartFrame, floorSpot, dpr);
    expect(countMagentaPixels(offStartFrame.data)).toBeGreaterThan(20);

    // Step 1 (green light ON): surrounding floor turns green while placeholder stays magenta.
    await page.evaluate(() => window.testHook!.advance(1));
    expect((await readLampLight())?.color).toBe("#00ff22");
    const litFrame = await readCanvasPixels(page);
    const litFloorRgb = averageRgbNear(litFrame, floorSpot, dpr);
    expect(litFloorRgb.g - offFloorRgb.g).toBeGreaterThan(25);
    expect(countMagentaPixels(litFrame.data)).toBeGreaterThan(20);

    // Step 8 (light turned back off to null): placeholder stays magenta instead of going dark.
    await page.evaluate(() => window.testHook!.advance(7));
    expect(await readLampLight()).toBeNull();
    expect(
      countMagentaPixels((await readCanvasPixels(page)).data),
    ).toBeGreaterThan(20);
  });
});

test("the canvas is not blank", async ({ page }) => {
  await openMission(page);
  const pixels = (await readCanvasPixels(page)).data;
  const colors = new Set<number>();
  for (let i = 0; i < pixels.length; i += 4) {
    colors.add(
      ((pixels[i] ?? 0) << 16) |
        ((pixels[i + 1] ?? 0) << 8) |
        (pixels[i + 2] ?? 0),
    );
  }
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
    const list = page.getByRole("list", { name: "Missions" });
    await expect(list).toBeVisible();
    expect(await page.evaluate(() => "testHook" in window)).toBe(false);

    await list.getByRole("button", { name: /Station yard/i }).click();
    await expect(page.getByRole("status")).toBeHidden();
    await expect(page.locator("canvas")).toBeVisible();
    expect(await page.evaluate(() => "testHook" in window)).toBe(false);
  } finally {
    await app.close();
  }
});

test("credits can be opened and closed from the Mission list and while playing", async ({
  page,
}) => {
  await page.goto("/");

  // Reachable from the Mission list.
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

  // Also reachable while playing a Mission.
  await page
    .getByRole("list", { name: "Missions" })
    .getByRole("button", { name: /Station yard/i })
    .click();
  await page.waitForFunction(() => window.testHook?.ready === true);

  await expect(openButton).toBeVisible();
  await openButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("opening and closing credits does not steer the android or leave a key stuck", async ({
  page,
}) => {
  await openMission(page, "/?paused");

  const openButton = page.getByRole("button", { name: "Credits" });
  const dialog = page.getByRole("dialog", { name: "Credits" });

  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  const beforeCredits = await androidPosition(page);
  expect(beforeCredits.x).toBeGreaterThan(0);

  await openButton.click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await androidPosition(page)).toEqual(beforeCredits);
  await page.keyboard.up("ArrowRight");
  await page.keyboard.up("ShiftLeft");

  await page.keyboard.press("Space");
  await page.keyboard.down("ArrowUp");
  await page.keyboard.down("KeyW");
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await androidPosition(page)).toEqual(beforeCredits);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.up("ArrowUp");
  await page.keyboard.up("KeyW");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await androidPosition(page)).toEqual(beforeCredits);

  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  await expect(dialog).toBeHidden();
  expect((await androidPosition(page)).y).toBeCloseTo(1.5, 2);
  await page.evaluate(() => window.testHook!.advance(18));
  expect((await androidPosition(page)).y).toBe(0);

  await openButton.focus();
  await page.keyboard.press("Space");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await androidPosition(page)).y).toBe(0);

  const closeButton = dialog.getByRole("button", { name: "Close" });
  await closeButton.focus();
  await page.keyboard.press("Space");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.testHook!.advance(10));
  expect((await androidPosition(page)).y).toBe(0);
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

test("normal build publishes all assets in assets/, downloads only those used by the chosen Mission, and omits metadata", async ({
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
    copyTree(resolvePath("missions"), join(projectDir, "missions"));
    symlinkSync(resolvePath("node_modules"), join(projectDir, "node_modules"));

    // Add an unused asset alongside the existing ones.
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
    expect(emitted.some((file) => /supply-crate.*\.glb$/.test(file))).toBe(
      true,
    );
    expect(emitted.some((file) => /landing.*\.mp3$/.test(file))).toBe(true);
    expect(emitted.some((file) => /station-hum.*\.mp3$/.test(file))).toBe(true);
    expect(emitted.some((file) => /door-sound.*\.mp3$/.test(file))).toBe(true);
    expect(
      emitted.some((file) => /floor-metal-plate.*\.webp$/.test(file)),
    ).toBe(true);
    expect(emitted.some((file) => /floor-carpet.*\.webp$/.test(file))).toBe(
      true,
    );
    expect(emitted.some((file) => /floor-grating.*\.webp$/.test(file))).toBe(
      true,
    );
    expect(emitted.some((file) => /unused-crate.*\.glb$/.test(file))).toBe(
      true,
    );
    expect(emitted.some((file) => file.endsWith("asset.json"))).toBe(false);
    expect(emitted.some((file) => file.includes("reference"))).toBe(false);

    // Serving the build and playing Station yard downloads only its used Assets.
    const requestedUrls: string[] = [];
    page.on("request", (request) => requestedUrls.push(request.url()));

    app = await serveBuild(outDir);
    await page.goto(app.url);
    await page
      .getByRole("list", { name: "Missions" })
      .getByRole("button", { name: /Station yard/i })
      .click();
    await expect(page.getByRole("status")).toBeHidden();
    await expect(page.locator("canvas")).toBeVisible();
    expect(countMagentaPixels((await readCanvasPixels(page)).data)).toBe(0);

    expect(requestedUrls.some((url) => /android.*\.glb$/.test(url))).toBe(true);
    expect(requestedUrls.some((url) => /supply-crate.*\.glb$/.test(url))).toBe(
      true,
    );
    expect(requestedUrls.some((url) => /landing.*\.mp3$/.test(url))).toBe(true);
    expect(requestedUrls.some((url) => /station-hum.*\.mp3$/.test(url))).toBe(
      true,
    );
    expect(
      requestedUrls.some((url) => /floor-metal-plate.*\.webp$/.test(url)),
    ).toBe(true);
    expect(requestedUrls.some((url) => url.includes("floor-carpet"))).toBe(
      false,
    );
    expect(requestedUrls.some((url) => url.includes("floor-grating"))).toBe(
      false,
    );
    expect(requestedUrls.some((url) => url.includes("unused-crate"))).toBe(
      false,
    );
    expect(requestedUrls.some((url) => url.includes("door-sound"))).toBe(false);
  } finally {
    await app?.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test("Mission list sorts all Missions in missions/ by title", async ({
  page,
}, testInfo) => {
  const projectDir = mkdtempSync(join(tmpdir(), "k-bot-missions-list-"));
  const outDir = testInfo.outputPath("missions-list-build");
  let app: Awaited<ReturnType<typeof serveBuild>> | undefined;
  try {
    writeFileSync(join(projectDir, "index.html"), readFileSync("index.html"));
    writeFileSync(join(projectDir, "CREDITS.md"), readFileSync("CREDITS.md"));
    copyTree(resolvePath("src"), join(projectDir, "src"));
    copyTree(resolvePath("assets"), join(projectDir, "assets"));
    symlinkSync(resolvePath("node_modules"), join(projectDir, "node_modules"));

    const missionsDir = join(projectDir, "missions");
    mkdirSync(missionsDir, { recursive: true });
    for (const [file, id, title, description] of [
      ["c.json", "id-z", "Zebra dock", "Last alphabetically."],
      ["a.json", "id-a", "Alpha bay", "First alphabetically."],
      ["b.json", "id-m", "Middle corridor", "In the middle."],
    ]) {
      writeFileSync(
        join(missionsDir, file!),
        JSON.stringify(makeCustomMission({ id, title, description })),
      );
    }

    await build({
      root: projectDir,
      configFile: false,
      logLevel: "silent",
      build: { outDir },
    });

    app = await serveBuild(outDir);
    await page.goto(app.url);
    const titles = await page.locator(".mission-item-title").allTextContents();
    expect(titles).toEqual(["Alpha bay", "Middle corridor", "Zebra dock"]);
    const descriptions = await page
      .locator(".mission-item-description")
      .allTextContents();
    expect(descriptions).toEqual([
      "First alphabetically.",
      "In the middle.",
      "Last alphabetically.",
    ]);
  } finally {
    await app?.close();
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test("credits show assets from asset.json without publishing prompts or settings", async ({
  page,
}, testInfo) => {
  const projectDir = mkdtempSync(join(tmpdir(), "k-bot-credits-"));
  const outDir = testInfo.outputPath("build-with-assets");
  let app: Awaited<ReturnType<typeof serveBuild>> | undefined;
  try {
    writeFileSync(join(projectDir, "index.html"), readFileSync("index.html"));
    copyTree(resolvePath("src"), join(projectDir, "src"));
    copyTree(resolvePath("missions"), join(projectDir, "missions"));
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
  await openMission(page, "/?paused");
  await page.evaluate(() => window.testHook!.advance(60));
  expect(await startedSounds(page)).toEqual([]);

  await page.locator("canvas").click();
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  await page.evaluate(() => window.testHook!.advance(120));
  await page.locator("canvas").click();
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  await openMission(page, "/?paused");
  expect(await startedSounds(page)).toEqual([]);
  await page.keyboard.press("ArrowRight");
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);
});

test("landing plays once per jump at its world position, even across multi-step frames, and not after Restart", async ({
  page,
}) => {
  await openMission(page, "/?paused");

  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(18));
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  await page.evaluate(() => window.testHook!.advance(18));
  await page.keyboard.up("ArrowRight");
  const landedAt = await androidPosition(page);
  expect(landedAt.y).toBe(0);
  expect(Math.hypot(landedAt.x, landedAt.z)).toBeCloseTo(1.2);
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    { name: "landing", loop: false, position: landedAt },
  ]);

  await page.evaluate(() => window.testHook!.advance(20));
  expect(await startedSounds(page)).toHaveLength(2);

  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(50));
  await page.keyboard.up("ArrowRight");
  const afterWalk = await androidPosition(page);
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

  // Restarting mid-jump leaves no landing sound from the previous run.
  await page.keyboard.press("Space");
  await page.evaluate(() => window.testHook!.advance(10));
  await restart(page);
  await page.evaluate(() => window.testHook!.advance(40));
  expect(
    (await startedSounds(page)).filter((entry) => entry.name === "landing"),
  ).toEqual([]);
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
  await openMission(page, "/?paused");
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
  await openMission(page, "/?paused");
  expect(await isMuted(page)).toBe(false);

  await page.keyboard.down("KeyM");
  expect(await isMuted(page)).toBe(true);
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  await page.waitForTimeout(600);
  expect(await isMuted(page)).toBe(true);
  await page.keyboard.up("KeyM");

  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(false);

  for (const modifier of ["Control", "Meta", "Alt"]) {
    await page.keyboard.down(modifier);
    await page.keyboard.press("KeyM");
    await page.keyboard.up(modifier);
    expect(await isMuted(page)).toBe(false);
  }

  await page.getByRole("button", { name: "Credits" }).click();
  const dialog = page.getByRole("dialog", { name: "Credits" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(false);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(true);
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await androidPosition(page)).toEqual(START);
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
  await page
    .getByRole("list", { name: "Missions" })
    .getByRole("button", { name: /Station yard/i })
    .click();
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
    await openMission(page, "/?paused");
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
    await openMission(page, "/?paused");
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
  const facing = () =>
    page.evaluate(() => window.testHook!.state!.android.facing);

  await openMission(page, "/?paused");
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual({ x: 0, z: 1 });

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");
  const walkedFacing = await facing();
  expect(walkedFacing.x).toBeCloseTo(Math.SQRT1_2);
  expect(walkedFacing.z).toBeCloseTo(-Math.SQRT1_2);

  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("run");

  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");

  await page.keyboard.up("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual(walkedFacing);

  await restart(page);
  expect(await playingClip(page)).toBeNull();
  expect(await facing()).toEqual({ x: 0, z: 1 });
});

test("walking animates the figure, stopping restores a still pose, and turning changes its facing", async ({
  page,
}) => {
  await openMission(page, "/?paused");
  const startFacingZ = await readCanvasPixels(page);

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(10));
  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await androidPosition(page)).toEqual({
    x: expect.closeTo(0, 5),
    y: 0,
    z: expect.closeTo(0, 5),
  });
  expect(await playingClip(page)).toBe("walk");
  const walkingLeftAtOrigin = await readCanvasPixels(page);

  await page.keyboard.up("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await playingClip(page)).toBeNull();
  const standingLeftAtOrigin = await readCanvasPixels(page);

  expect(
    countDifferentPixels(walkingLeftAtOrigin.data, standingLeftAtOrigin.data),
  ).toBeGreaterThan(20);
  expect(
    countDifferentPixels(startFacingZ.data, standingLeftAtOrigin.data),
  ).toBeGreaterThan(20);
});

test("animations freeze while paused and the same Simulation Step gives the same picture", async ({
  page,
}) => {
  await openMission(page, "/?paused");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect(await playingClip(page)).toBe("walk");
  const pausedFirst = await readCanvasPixels(page);

  await page.waitForTimeout(250);
  const pausedSecond = await readCanvasPixels(page);
  expect(countDifferentPixels(pausedFirst.data, pausedSecond.data)).toBe(0);

  await page.keyboard.up("ArrowRight");
  await restart(page);

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => {
    for (let i = 0; i < 15; i++) window.testHook!.advance(1);
  });
  await page.keyboard.up("ArrowRight");
  const stepByStep = await readCanvasPixels(page);
  expect(countDifferentPixels(pausedFirst.data, stepByStep.data)).toBe(0);
});

test("playback speed follows movement speed along the ground edge", async ({
  page,
}) => {
  await openMission(page, "/?paused");

  async function reachRightEdge() {
    await page.keyboard.down("ArrowDown");
    await page.keyboard.down("ArrowRight");
    await page.evaluate(() => window.testHook!.advance(305));
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("ArrowRight");
    expect(await androidPosition(page)).toEqual({ x: 10, y: 0, z: 0 });
  }

  await reachRightEdge();

  await page.keyboard.down("ArrowDown");
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(1));
  await page.keyboard.up("ArrowDown");
  await page.keyboard.up("ArrowRight");
  expect(await playingClip(page)).toBeNull();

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
  expect(await androidPosition(page)).toEqual({
    x: 10,
    y: 0,
    z: expect.closeTo(0, 5),
  });
  const fullSpeedFrame = await readCanvasPixels(page);

  await restart(page);
  await reachRightEdge();

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowRight");

  await page.keyboard.down("ArrowDown");
  await page.evaluate(() => window.testHook!.advance(27));
  await page.keyboard.up("ArrowDown");
  expect(await playingClip(page)).toBe("walk");
  expect(await androidPosition(page)).toEqual({
    x: 10,
    y: 0,
    z: expect.closeTo(0, 5),
  });
  const reducedSpeedFrame = await readCanvasPixels(page);

  expect(
    countDifferentPixels(fullSpeedFrame.data, reducedSpeedFrame.data),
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
  await page.route("**/android*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: idleOnlyGlb,
    }),
  );

  await openMission(page, "/?paused");
  expect(await playingClip(page)).toBe("idle");
  const idleStart = await readCanvasPixels(page);

  await page.waitForTimeout(250);
  expect(
    countDifferentPixels(idleStart.data, (await readCanvasPixels(page)).data),
  ).toBe(0);

  await page.evaluate(() => window.testHook!.advance(30));
  expect(await playingClip(page)).toBe("idle");
  const idleMid = await readCanvasPixels(page);
  expect(countDifferentPixels(idleStart.data, idleMid.data)).toBeGreaterThan(
    20,
  );

  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await playingClip(page)).toBeNull();

  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(10));
  expect(await playingClip(page)).toBeNull();
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.up("ArrowRight");
});

test("the Automatic door Mission from the list visibly opens and closes by itself through Object Code", async ({
  page,
}) => {
  const pointerGlb = await createPointerGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: pointerGlb,
    }),
  );

  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  await page.goto("/?paused");
  const list = page.getByRole("list", { name: "Missions" });
  const doorMission = list.getByRole("button", { name: /Automatic door/i });
  await expect(doorMission).toBeVisible();
  await doorMission.click();
  await page.waitForFunction(() => window.testHook?.ready === true);

  const leafX = () =>
    page.evaluate(
      () =>
        window.testHook!.state!.objects.find((o) => o.id === "door-1")!.parts[
          "leaf"
        ]!.position.x,
    );

  // Door starts closed at world (0, 0, -1.5); pointer fin sits around (0, 0.8, -0.6).
  expect(await leafX()).toBe(0);
  const closedSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0, y: 0.8, z: -0.6 }),
  );
  const openSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 2.5, y: 0.8, z: -0.6 }),
  );
  const closedFrame = await readCanvasPixels(page);
  expect(countCyanNear(closedFrame, closedSpot, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(closedFrame, openSpot, dpr)).toBe(0);

  // Advance 90 steps (0.5 s wait + 1 s open): leaf visibly slides to x = 2.5.
  await page.evaluate(() => window.testHook!.advance(90));
  expect(await leafX()).toBe(2.5);
  const openFrame = await readCanvasPixels(page);
  expect(countCyanNear(openFrame, openSpot, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(openFrame, closedSpot, dpr)).toBe(0);

  // Advance 121 more steps (1 s wait + 1 s close + log): leaf visibly closes back to x = 0.
  await page.evaluate(() => window.testHook!.advance(121));
  expect(await leafX()).toBe(0);
  const reclosedFrame = await readCanvasPixels(page);
  expect(countCyanNear(reclosedFrame, closedSpot, dpr)).toBeGreaterThan(10);
  expect(countCyanNear(reclosedFrame, openSpot, dpr)).toBe(0);

  const codeLogs = await page.evaluate(() =>
    window.testHook!.log.filter((e) => e.kind === "code").map((e) => e.text),
  );
  expect(codeLogs).toEqual(["Door opened", "Door closed"]);

  // Restart returns the door cleanly to closed and opens it again.
  await restart(page);
  expect(await leafX()).toBe(0);
  await page.evaluate(() => window.testHook!.advance(90));
  expect(await leafX()).toBe(2.5);
});

test("Rendering interpolates moving Parts and the android smoothly between two Simulation Steps", async ({
  page,
}) => {
  const pointerGlb = await createPointerGlb();
  for (const model of ["supply-crate", "android"]) {
    await page.route(`**/${model}*.glb`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "model/gltf-binary",
        body: pointerGlb,
      }),
    );
  }

  // Control animation frames to simulate a 120 Hz screen (8 ms sub-step frames).
  await page.addInitScript(() => {
    let nextId = 1;
    let pending: { id: number; cb: FrameRequestCallback }[] = [];
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      pending.push({ id, cb });
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      pending = pending.filter((entry) => entry.id !== id);
    };
    Object.defineProperty(window, "__renderFrame", {
      value(timestamp: number, capturePixels: boolean) {
        const batch = pending;
        pending = [];
        for (const entry of batch) entry.cb(timestamp);
        if (!capturePixels) {
          return { step: window.testHook!.state!.step, data: [] };
        }
        const canvas = document.querySelector("canvas")!;
        const copy = new OffscreenCanvas(canvas.width, canvas.height);
        const context = copy.getContext("2d")!;
        context.drawImage(canvas, 0, 0);
        const { data } = context.getImageData(0, 0, copy.width, copy.height);
        return {
          step: window.testHook!.state!.step,
          data: Array.from(data),
        };
      },
    });
  });

  await page.setViewportSize({ width: 640, height: 480 });

  const fastDoorMission = makeCustomMission({
    definitions: {
      "fast-door": {
        name: "Fast door",
        parts: {
          leaf: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  behave(async () => {",
          "    await self.parts.leaf.moveTo({ x: 6 }, 0.25);",
          "  });",
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 2 },
        rotation: 180,
      },
      {
        id: "door-1",
        definition: "fast-door",
        position: { x: 0, y: 0, z: -1 },
        rotation: 0,
      },
    ],
  });

  await openMission(page, "/", { mission: fastDoorMission, seed: 1 });

  const renderAt = (timestamp: number, capturePixels = true) =>
    page.evaluate(
      ({ ts, capture }): { step: number; data: number[] } => {
        const render: unknown = Reflect.get(window, "__renderFrame");
        if (typeof render !== "function") {
          throw new Error("__renderFrame helper missing");
        }
        const result: unknown = Reflect.apply(render, window, [ts, capture]);
        if (
          typeof result !== "object" ||
          result === null ||
          !("step" in result) ||
          !("data" in result) ||
          typeof result.step !== "number" ||
          !Array.isArray(result.data)
        ) {
          throw new Error("Unexpected __renderFrame result");
        }
        return {
          step: result.step,
          data: result.data.filter(
            (entry): entry is number => typeof entry === "number",
          ),
        };
      },
      { ts: timestamp, capture: capturePixels },
    );

  const STEP_MS = 1000 / 60;
  // Establish baseline frame, then advance 2 exact Simulation Steps so the Part is mid-move.
  await renderAt(1000, false);
  await renderAt(1000 + STEP_MS, false);
  const startOfStep = await renderAt(1000 + 2 * STEP_MS + 0.1);
  expect(startOfStep.step).toBe(2);

  // Advance half a 60 Hz step: Simulation Step stays at 2, yet the moving Part visibly shifts.
  const midStepPart = await renderAt(1000 + 2.5 * STEP_MS);
  expect(midStepPart.step).toBe(2);
  expect(
    countDifferentPixels(startOfStep.data, midStepPart.data),
  ).toBeGreaterThan(20);

  // Finish the door's 0.25 s movement (15 steps), then move the android and verify sub-step interpolation.
  for (let step = 3; step <= 20; step++) {
    await renderAt(1000 + step * STEP_MS + 0.1, false);
  }
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ShiftLeft");
  await renderAt(1000 + 21 * STEP_MS + 0.1, false);
  const androidStart = await renderAt(1000 + 22 * STEP_MS + 0.1);
  const androidMidStep = await renderAt(1000 + 22.5 * STEP_MS);
  await page.keyboard.up("ShiftLeft");
  await page.keyboard.up("ArrowRight");

  expect(androidMidStep.step).toBe(androidStart.step);
  expect(
    countDifferentPixels(androidStart.data, androidMidStep.data),
  ).toBeGreaterThan(20);

  // The camera follows the android, so the ground moves while the android stays at the same place on
  // the screen. Without interpolation it would be drawn more than a pixel ahead of the camera.
  const android = await androidPosition(page);
  const spot = await page.evaluate(
    (position) => window.testHook!.toScreen(position),
    android,
  );
  const size = { width: 640, height: 480 };
  const before = middleOfCyan({ ...size, data: androidStart.data }, spot, 80);
  const after = middleOfCyan({ ...size, data: androidMidStep.data }, spot, 80);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5);
});

async function openMissionFile(page: Page, name: string, contents: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Open file" }).click(),
  ]);
  await chooser.setFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(contents),
  });
}

test("Open file starts a Mission that is not in the repo, and works cleanly with Restart and Back to the list", async ({
  page,
}) => {
  await page.goto("/?paused");
  await page.evaluate(() => {
    document.documentElement.dataset["pageMarker"] = "same-page";
  });

  const externalMission = makeCustomMission({
    id: "99999999-9999-4999-8999-999999999999",
    title: "External hangar",
    description: "Loaded from outside the repository.",
    goal: "Walk across the external hangar.",
    definitions: {
      beacon: {
        name: "Beacon",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: ['on(MISSION_STARTED, () => log("external ready"));'],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 1, y: 0, z: 2 },
        rotation: 0,
      },
      {
        id: "beacon-1",
        definition: "beacon",
        position: { x: 0, y: 0, z: 0 },
      },
    ],
  });

  await expect(page.getByRole("button", { name: "Open file" })).toBeVisible();
  await openMissionFile(
    page,
    "external-hangar.json",
    JSON.stringify(externalMission, null, 2),
  );

  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(
    page.getByRole("heading", { name: "External hangar" }),
  ).toBeVisible();
  await expect(
    page.getByText("Walk across the external hangar."),
  ).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();
  expect(await androidPosition(page)).toEqual({ x: 1, y: 0, z: 2 });

  await page.evaluate(() => window.testHook!.advance(1));
  expect(
    await page.evaluate(() =>
      window.testHook!.log.some(
        (entry) => entry.kind === "code" && entry.text === "external ready",
      ),
    ),
  ).toBe(true);

  // Restart and Back to the list keep the same page without reloading.
  await restart(page);
  expect(await androidPosition(page)).toEqual({ x: 1, y: 0, z: 2 });
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByRole("list", { name: "Missions" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
});

test("Open file refuses a faulty file naming the place, and lets the player choose another file or Mission at once", async ({
  page,
}) => {
  await page.goto("/?paused");

  // 1. Invalid JSON refuses and names the faulty line.
  await openMissionFile(
    page,
    "broken.json",
    '{\n  "formatVersion": 1,\n  "title": ,\n}',
  );
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/line 3\b/i);
  await expect(page.getByRole("list", { name: "Missions" })).toBeVisible();
  expect(await page.evaluate(() => window.testHook!.view)).toBe("list");

  // 2. Wrong structure refuses and names the faulty path.
  const badStructure = makeCustomMission({
    bounds: { minX: 0.5, minZ: 0, maxX: 10, maxZ: 10 },
  });
  await openMissionFile(page, "bad-bounds.json", JSON.stringify(badStructure));
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/bounds\.minX/);

  // 3. Immediately opening a valid file works at once and clears the error.
  const validMission = makeCustomMission({
    id: "77777777-7777-4777-8777-777777777777",
    title: "Recovered mission",
    goal: "Started right after refusal.",
  });
  await openMissionFile(page, "valid.json", JSON.stringify(validMission));
  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(
    page.getByRole("heading", { name: "Recovered mission" }),
  ).toBeVisible();

  // 4. Return to list, trigger a refusal again, and choose a built-in Mission from the list at once.
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(alert).toBeHidden();
  await openMissionFile(
    page,
    "newer.json",
    JSON.stringify(makeCustomMission({ formatVersion: 99 })),
  );
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/formatVersion/);

  await page
    .getByRole("list", { name: "Missions" })
    .getByRole("button", { name: /Station yard/i })
    .click();
  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(
    page.getByRole("heading", { name: "Station yard" }),
  ).toBeVisible();
});

test("Open file starts a Mission with small mistakes and writes them to the browser console", async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning") warnings.push(message.text());
  });

  await page.goto("/?paused");

  const missionWithWarnings = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888888",
    title: "Mission with mistakes",
    goal: "Run despite small mistakes.",
    floor: { type: "mystery-floor", tiles: [] },
    definitions: {
      door: {
        name: "Door",
        parts: {},
        builtIn: {},
        properties: {
          opener: { type: "reference", default: null },
        },
        actions: {},
        code: [],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "door-1",
        definition: "door",
        position: { x: 2, y: 0, z: 0 },
        properties: {
          opener: "missing-button",
          unknownProp: "extra",
        },
      },
    ],
  });

  await openMissionFile(
    page,
    "mission-with-mistakes.json",
    JSON.stringify(missionWithWarnings),
  );

  await page.waitForFunction(() => window.testHook?.ready === true);
  await expect(
    page.getByRole("heading", { name: "Mission with mistakes" }),
  ).toBeVisible();

  // Mistakes are recorded in plain-data log entries and written to the browser console.
  const logWarnings = await page.evaluate(() =>
    window
      .testHook!.log.filter((entry) => entry.kind === "warning")
      .map((entry) => entry.text),
  );
  expect(logWarnings.some((text) => text.includes("mystery-floor"))).toBe(true);
  expect(logWarnings.some((text) => text.includes("missing-button"))).toBe(
    true,
  );
  expect(logWarnings.some((text) => text.includes("unknownProp"))).toBe(true);

  expect(warnings.some((text) => text.includes("mystery-floor"))).toBe(true);
  expect(warnings.some((text) => text.includes("missing-button"))).toBe(true);
  expect(warnings.some((text) => text.includes("unknownProp"))).toBe(true);
});

test.describe("when Object Code hits an endless loop or memory limit", () => {
  test.use({ allowConsoleErrors: true });

  test("switches off only the offending objects, logs object, definition and line, and does not freeze the page", async ({
    page,
    consoleErrors,
  }) => {
    const faultyMission = makeCustomMission({
      id: "99999999-9999-4999-8999-999999999999",
      title: "Faulty objects",
      goal: "Stay responsive when objects misbehave.",
      definitions: {
        looper: {
          name: "Looper",
          parts: {},
          builtIn: {},
          properties: {},
          actions: {},
          code: ["on(MISSION_STARTED, () => {", "  while (true) {}", "});"],
        },
        memoryHog: {
          name: "Memory hog",
          parts: {},
          builtIn: {},
          properties: {},
          actions: {},
          code: [
            "const stash = [];",
            "on(MISSION_STARTED, () => {",
            "  while (true) stash.push([1, 2, 3]);",
            "});",
          ],
        },
        healthyDoor: {
          name: "Healthy door",
          parts: {
            leaf: {
              position: { x: 0, y: 0, z: 0 },
              rotation: 0,
              model: "supply-crate",
              shapes: [],
              blocks: false,
              blocksView: false,
              walkable: false,
              routesLeadThrough: false,
              floorType: null,
              light: null,
            },
          },
          builtIn: {},
          properties: {},
          actions: {},
          code: [
            "on(MISSION_STARTED, async () => {",
            "  await self.parts.leaf.moveTo({ x: 2 }, 0.25);",
            '  log("door-opened");',
            "});",
          ],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 0 },
        },
        {
          id: "loop-1",
          definition: "looper",
          position: { x: 1, y: 0, z: 0 },
        },
        {
          id: "hog-1",
          definition: "memoryHog",
          position: { x: 2, y: 0, z: 0 },
        },
        {
          id: "door-1",
          definition: "healthyDoor",
          position: { x: 3, y: 0, z: 0 },
        },
      ],
    });

    await openMission(page, "/?paused", { mission: faultyMission, seed: 1 });
    await page.keyboard.down("ArrowRight");
    await page.evaluate(() => window.testHook!.advance(20));
    await page.keyboard.up("ArrowRight");

    // Only the two offending objects were switched off; the android and healthy door went on.
    const disabled = await page.evaluate(
      () => window.testHook!.state!.disabledObjects,
    );
    expect(disabled).toEqual(["loop-1", "hog-1"]);

    const doorLeafX = await page.evaluate(
      () =>
        window.testHook!.state!.objects.find((o) => o.id === "door-1")!.parts[
          "leaf"
        ]!.position.x,
    );
    expect(doorLeafX).toBe(2);
    expect(await distanceFromStart(page)).toBeGreaterThan(0.5);

    // Runner log records both errors with object, definition and line (endless loop line can be slightly off).
    const logErrors = await page.evaluate(() =>
      window.testHook!.log.filter((entry) => entry.kind === "error"),
    );
    expect(logErrors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          object: "loop-1",
          definition: "looper",
          line: expect.any(Number),
          text: expect.stringMatching(/interrupted/),
        }),
        expect.objectContaining({
          object: "hog-1",
          definition: "memoryHog",
          line: 3,
          text: expect.stringMatching(/out of memory/),
        }),
      ]),
    );
    const loopLine = logErrors.find((e) => e.object === "loop-1")!.line!;
    expect(loopLine).toBeGreaterThanOrEqual(1);
    expect(loopLine).toBeLessThanOrEqual(3);

    // Browser console includes object, definition and line for both errors.
    expect(
      consoleErrors.some(
        (message) =>
          message.includes("loop-1") &&
          message.includes("looper") &&
          message.includes(`line ${loopLine}`) &&
          /interrupted/.test(message),
      ),
    ).toBe(true);
    expect(
      consoleErrors.some(
        (message) =>
          message.includes("hog-1") &&
          message.includes("memoryHog") &&
          message.includes("line 3") &&
          /out of memory/.test(message),
      ),
    ).toBe(true);
  });
});

test("shows Solved when Object Code calls mission.solve(), stands still, and Restart or Back to the list clears the result", async ({
  page,
}) => {
  const solvableMission = makeCustomMission({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    title: "Quick escape",
    goal: "Reach the exit.",
    definitions: {
      goal: {
        name: "Goal",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          "  await wait(0.1);",
          "  mission.solve();",
          '  mission.fail("Should be ignored");',
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "goal-1",
        definition: "goal",
        position: { x: 2, y: 0, z: 0 },
      },
    ],
  });

  await openMission(page, "/?paused", { mission: solvableMission, seed: 11 });
  await page.evaluate(() => {
    document.documentElement.dataset["pageMarker"] = "same-page";
  });

  // Steps 1..6: still running; wait(0.1) finishes on step 6 and resumes on step 7.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(6));
  expect(await page.evaluate(() => window.testHook!.view)).toBe("playing");
  expect(await page.evaluate(() => window.testHook!.state!.outcome)).toEqual({
    status: "running",
  });
  await expect(page.getByRole("heading", { name: "Solved" })).toBeHidden();
  const posAtStep6 = await androidPosition(page);

  // Step 7: mission.solve() runs, step 7 completes (android moves), and Simulation then stands still.
  await page.evaluate(() => window.testHook!.advance(1));
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => window.testHook!.view)).toBe("result");
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(7);
  expect(await page.evaluate(() => window.testHook!.state!.outcome)).toEqual({
    status: "solved",
  });
  const posAtStep7 = await androidPosition(page);
  expect(posAtStep7.x).toBeGreaterThan(posAtStep6.x);

  const resultRegion = page.getByRole("region", { name: "Solved" });
  await expect(resultRegion).toBeVisible();
  await expect(
    resultRegion.getByRole("heading", { name: "Solved" }),
  ).toBeVisible();
  await expect(resultRegion).not.toContainText("Should be ignored");
  await expect(page.getByRole("button", { name: "Restart" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back to the list" }),
  ).toBeVisible();

  // Credits stay reachable from the result view.
  await page.getByRole("button", { name: "Credits" }).click();
  await expect(page.getByRole("dialog", { name: "Credits" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Credits" })).toBeHidden();

  // Further inputs and advance calls leave the Simulation standing still.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(20));
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(7);
  expect(await androidPosition(page)).toEqual(posAtStep7);

  // Restart runs from the beginning without reloading and leaves nothing of the old result.
  const seedBeforeRestart = await page.evaluate(() => window.testHook!.seed);
  await page.getByRole("button", { name: "Restart" }).click();
  await page.waitForFunction(
    () =>
      window.testHook?.ready === true && window.testHook?.view === "playing",
  );
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await page.evaluate(() => window.testHook!.seed)).not.toBe(
    seedBeforeRestart,
  );
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(0);
  expect(await page.evaluate(() => window.testHook!.state!.outcome)).toEqual({
    status: "running",
  });
  expect(await androidPosition(page)).toEqual(START);
  await expect(page.getByRole("heading", { name: "Solved" })).toBeHidden();
  await expect(page.getByText("Solved")).toHaveCount(0);

  // Play again until solved, then go Back to the list without reloading.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(7));
  await page.keyboard.up("ArrowRight");
  expect(await androidPosition(page)).not.toEqual(START);
  await expect(page.getByRole("region", { name: "Solved" })).toBeVisible();

  await page.getByRole("button", { name: "Back to the list" }).click();
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await page.evaluate(() => window.testHook!.view)).toBe("list");
  await expect(page.getByRole("list", { name: "Missions" })).toBeVisible();
  await expect(page.getByText("Solved")).toHaveCount(0);
});

test("shows Failed with the reason in real time, stands still, and clears the reason on Restart", async ({
  page,
}) => {
  const failableMission = makeCustomMission({
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    title: "Alarm test",
    goal: "Stay out of sight.",
    definitions: {
      camera: {
        name: "Camera",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          "  await wait(0.1);",
          '  mission.fail("Spotted by camera");',
          "  mission.solve();",
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "cam-1",
        definition: "camera",
        position: { x: 3, y: 0, z: 0 },
      },
    ],
  });

  await openMission(page, "/", { mission: failableMission, seed: 22 });
  await page.evaluate(() => {
    document.documentElement.dataset["pageMarker"] = "same-page";
  });

  // Runs in real time without ?paused and stops automatically when failed.
  await page.waitForFunction(() => window.testHook?.view === "result");
  expect(await page.evaluate(() => window.testHook!.state!.outcome)).toEqual({
    status: "failed",
    reason: "Spotted by camera",
  });

  const resultRegion = page.getByRole("region", { name: "Failed" });
  await expect(resultRegion).toBeVisible();
  await expect(
    resultRegion.getByRole("heading", { name: "Failed" }),
  ).toBeVisible();
  await expect(resultRegion).toContainText("Spotted by camera");
  await expect(page.getByRole("button", { name: "Restart" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Back to the list" }),
  ).toBeVisible();

  // Simulation stands still even in real time while holding movement keys.
  const stoppedStep = await page.evaluate(() => window.testHook!.state!.step);
  const stoppedPos = await androidPosition(page);
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(
    stoppedStep,
  );
  expect(await androidPosition(page)).toEqual(stoppedPos);

  // Pause before clicking Restart so we can inspect step 0 cleanly.
  await page.evaluate(() => window.testHook!.pause());
  await page.getByRole("button", { name: "Restart" }).click();
  await page.waitForFunction(
    () =>
      window.testHook?.ready === true && window.testHook?.view === "playing",
  );
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(0);
  expect(await page.evaluate(() => window.testHook!.state!.outcome)).toEqual({
    status: "running",
  });
  expect(await androidPosition(page)).toEqual(START);
  await expect(page.getByText("Failed")).toHaveCount(0);
  await expect(page.getByText("Spotted by camera")).toHaveCount(0);

  // Back to the list returns cleanly without reloading.
  await page.getByRole("button", { name: "Back to the list" }).click();
  expect(await page.evaluate(() => window.testHook!.view)).toBe("list");
  await expect(page.getByRole("list", { name: "Missions" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
});

/** Averages RGB channels within a square around a CSS-pixel screen position. */
function averageRgbNear(
  frame: { width: number; height: number; data: ArrayLike<number> },
  point: { x: number; y: number },
  dpr: number,
  radius = 18,
): { r: number; g: number; b: number } {
  const cx = Math.round(point.x * dpr);
  const cy = Math.round(point.y * dpr);
  const minX = Math.max(0, cx - radius);
  const maxX = Math.min(frame.width - 1, cx + radius);
  const minY = Math.max(0, cy - radius);
  const maxY = Math.min(frame.height - 1, cy + radius);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const idx = (py * frame.width + px) * 4;
      r += frame.data[idx] ?? 0;
      g += frame.data[idx + 1] ?? 0;
      b += frame.data[idx + 2] ?? 0;
      count++;
    }
  }
  return { r: r / count, g: g / count, b: b / count };
}

test("Object Code switches a Part's light on, to another color, to flashing on game time, and off, and the browser sees every change", async ({
  page,
}) => {
  const bulbGlb = await createBulbGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: bulbGlb,
    }),
  );

  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  const lightMission = makeCustomMission({
    id: "33333333-3333-4333-8333-333333333333",
    title: "Light stages",
    goal: "Observe Part light transitions.",
    definitions: {
      beacon: {
        name: "Beacon",
        parts: {
          lamp: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, async () => {",
          '  self.parts.lamp.light = { color: "#ff1100", strength: 1.5, range: 8, flashing: false };',
          "  await wait(0.1);",
          '  self.parts.lamp.light = { color: "#00ff22", strength: 1.5, range: 8, flashing: false };',
          "  await wait(0.1);",
          '  self.parts.lamp.light = { color: "#ff1100", strength: 1.5, range: 8, flashing: true };',
          "  await wait(2);",
          "  self.parts.lamp.light = null;",
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 3 },
        rotation: 180,
        visible: false,
      },
      {
        id: "beacon-1",
        definition: "beacon",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
    ],
  });

  await openMission(page, "/?paused", { mission: lightMission, seed: 1 });
  // Sample both the glowing bulb itself and the surrounding floor illuminated by its PointLight.
  const bulbSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0, y: 0.8, z: 0.9 }),
  );
  const floorSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 1.5, y: 0, z: 0 }),
  );

  // Step 0: light starts unset (no surrounding light).
  const offStart = await readCanvasPixels(page);
  const offFloorRgb = averageRgbNear(offStart, floorSpot, dpr);

  // Step 1: steady red light ON -> both bulb glow and floor turn red.
  await page.evaluate(() => window.testHook!.advance(1));
  const redFrame = await readCanvasPixels(page);
  const redBulbRgb = averageRgbNear(redFrame, bulbSpot, dpr, 10);
  const redFloorRgb = averageRgbNear(redFrame, floorSpot, dpr);
  expect(redBulbRgb.r).toBeGreaterThan(redBulbRgb.b + 60);
  expect(redFloorRgb.r - offFloorRgb.r).toBeGreaterThan(25);
  expect(redFloorRgb.r - redFloorRgb.g).toBeGreaterThan(25);

  // Step 8: steady green light ON -> both bulb glow and floor turn green.
  await page.evaluate(() => window.testHook!.advance(7));
  const greenFrame = await readCanvasPixels(page);
  const greenBulbRgb = averageRgbNear(greenFrame, bulbSpot, dpr, 10);
  const greenFloorRgb = averageRgbNear(greenFrame, floorSpot, dpr);
  expect(greenBulbRgb.g - redBulbRgb.g).toBeGreaterThan(60);
  expect(greenFloorRgb.g - offFloorRgb.g).toBeGreaterThan(25);
  expect(greenFloorRgb.g - greenFloorRgb.r).toBeGreaterThan(25);

  // Step 15: flashing red ON phase (step 15 mod 60 = 15 < 30).
  await page.evaluate(() => window.testHook!.advance(7));
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(15);
  const flashOnFrame = await readCanvasPixels(page);
  const flashOnFloorRgb = averageRgbNear(flashOnFrame, floorSpot, dpr);
  expect(flashOnFloorRgb.r - offFloorRgb.r).toBeGreaterThan(25);

  // Flashing freezes while paused.
  await page.waitForTimeout(250);
  const flashOnPaused = await readCanvasPixels(page);
  expect(countDifferentPixels(flashOnFrame.data, flashOnPaused.data)).toBe(0);

  // Step 45: flashing red OFF phase (step 45 mod 60 = 45 >= 30) -> both bulb and floor go dark.
  await page.evaluate(() => window.testHook!.advance(30));
  expect(await page.evaluate(() => window.testHook!.state!.step)).toBe(45);
  const flashOffFrame = await readCanvasPixels(page);
  const flashOffBulbRgb = averageRgbNear(flashOffFrame, bulbSpot, dpr, 10);
  const flashOffFloorRgb = averageRgbNear(flashOffFrame, floorSpot, dpr);
  expect(redBulbRgb.r - flashOffBulbRgb.r).toBeGreaterThan(100);
  expect(flashOnFloorRgb.r - flashOffFloorRgb.r).toBeGreaterThan(25);

  // Step 140: light switched off (null) -> bulb stays dark and matches the flash-off frame.
  await page.evaluate(() => window.testHook!.advance(95));
  expect(
    await page.evaluate(
      () =>
        window.testHook!.state!.objects.find((o) => o.id === "beacon-1")!.parts[
          "lamp"
        ]!.light,
    ),
  ).toBeNull();
  const offEndFrame = await readCanvasPixels(page);
  expect(countDifferentPixels(flashOffFrame.data, offEndFrame.data)).toBe(0);

  // Flashing follows game time: after Restart, the same Simulation Steps give the exact same picture.
  await restart(page);
  await page.evaluate(() => window.testHook!.advance(15));
  const replayOn = await readCanvasPixels(page);
  expect(countDifferentPixels(flashOnFrame.data, replayOn.data)).toBe(0);

  await page.evaluate(() => window.testHook!.advance(30));
  const replayOff = await readCanvasPixels(page);
  expect(countDifferentPixels(flashOffFrame.data, replayOff.data)).toBe(0);
});

test("Alarm beacon Mission reports click and lasting siren with positions, and stops lasting sounds on state change, Restart, and Back to the list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await page.goto("/?paused");
  const list = page.getByRole("list", { name: "Missions" });
  const alarmButton = list.getByRole("button", { name: /Alarm beacon/i });
  await expect(alarmButton).toBeVisible();
  await alarmButton.click();
  await page.waitForFunction(() => window.testHook?.ready === true);

  // Unlock sound with a click on the canvas.
  await page.locator("canvas").click();
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);
  expect(await activeSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // Step 31: switch-1 clicks at (-2.2, 0, -1.5).
  await page.evaluate(() => window.testHook!.advance(31));
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    {
      name: "click",
      loop: false,
      position: { x: -2.2, y: 0, z: -1.5 },
      object: "switch-1",
    },
  ]);

  // Step 32: beacon-1 starts lasting siren at (2.2, 0, -1.5).
  await page.evaluate(() => window.testHook!.advance(1));
  expect(await startedSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    {
      name: "click",
      loop: false,
      position: { x: -2.2, y: 0, z: -1.5 },
      object: "switch-1",
    },
    {
      name: "siren",
      loop: true,
      position: { x: 2.2, y: 0, z: -1.5 },
      object: "beacon-1",
    },
  ]);
  expect(await activeSounds(page)).toEqual([
    { name: "station-hum", loop: true },
    {
      name: "siren",
      loop: true,
      position: { x: 2.2, y: 0, z: -1.5 },
      object: "beacon-1",
    },
  ]);

  // Muting with M still works while a lasting object sound is active.
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(true);
  await page.keyboard.press("KeyM");
  expect(await isMuted(page)).toBe(false);

  // Advance past the 3 s alarm duration -> siren ends when state clears self.sound to null.
  await page.evaluate(() => window.testHook!.advance(185));
  expect(await activeSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);

  // Restart while siren is active -> lasting siren ends immediately and does not leak into the new run.
  await restart(page);
  await page.evaluate(() => window.testHook!.advance(33));
  expect(
    (await activeSounds(page)).some(
      (entry) => entry.name === "siren" && entry.object === "beacon-1",
    ),
  ).toBe(true);

  await restart(page);
  expect(
    (await activeSounds(page)).some((entry) => entry.name === "siren"),
  ).toBe(false);

  // Advance until siren starts again, then click Back to the list -> all lasting sounds stop.
  await page.evaluate(() => window.testHook!.advance(33));
  expect(
    (await activeSounds(page)).some((entry) => entry.name === "siren"),
  ).toBe(true);

  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(list).toBeVisible();
  expect(await activeSounds(page)).toEqual([]);
  expect(await startedSounds(page)).toEqual([]);
});

test.describe("when Object Code requests a missing sound", () => {
  test.use({ allowConsoleErrors: true });

  test("a missing one-shot or lasting sound stays silent, is logged, and leaves the Mission running", async ({
    page,
    consoleErrors,
  }) => {
    const missingSoundMission = makeCustomMission({
      id: "44444444-4444-4444-8444-444444444444",
      title: "Missing sounds",
      goal: "Continue silently when sounds are missing.",
      definitions: {
        speaker: {
          name: "Speaker",
          parts: {},
          builtIn: {},
          properties: {},
          actions: {},
          code: [
            "on(MISSION_STARTED, () => {",
            '  self.playSound("no-such-click");',
            '  self.sound = "no-such-siren";',
            '  log("still-running");',
            "});",
          ],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 0 },
        },
        {
          id: "speaker-1",
          definition: "speaker",
          position: { x: 2, y: 0, z: 0 },
        },
      ],
    });

    await openMission(page, "/?paused", { mission: missingSoundMission });
    await page.locator("canvas").click();
    await page.evaluate(() => window.testHook!.advance(1));

    // Neither missing sound started or became active.
    expect(await startedSounds(page)).toEqual([]);
    expect(await activeSounds(page)).toEqual([]);

    // Both missing sounds were logged to the browser console and the Mission log.
    expect(consoleErrors.some((msg) => msg.includes("no-such-click"))).toBe(
      true,
    );
    expect(consoleErrors.some((msg) => msg.includes("no-such-siren"))).toBe(
      true,
    );
    const logTexts = await page.evaluate(() =>
      window.testHook!.log.map((entry) => entry.text),
    );
    expect(logTexts.some((text) => text.includes("no-such-click"))).toBe(true);
    expect(logTexts.some((text) => text.includes("no-such-siren"))).toBe(true);
    expect(logTexts).toContain("still-running");
  });
});

test("self.playAnimation(clip) visibly plays a model clip on game time without waiting", async ({
  page,
}) => {
  const animatedGlb = await createIdleOnlyModelGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: animatedGlb,
    }),
  );

  await page.setViewportSize({ width: 640, height: 480 });
  const animMission = makeCustomMission({
    id: "55555555-5555-4555-8555-555555555555",
    title: "Clip decoration",
    goal: "Watch the decorative clip play.",
    definitions: {
      prop: {
        name: "Prop",
        parts: {
          body: {
            position: { x: 0, y: 0, z: 0 },
            rotation: 0,
            model: "supply-crate",
            shapes: [],
            blocks: false,
            blocksView: false,
            walkable: false,
            routesLeadThrough: false,
            floorType: null,
            light: null,
          },
        },
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  self.playAnimation("idle");',
          '  log("did-not-wait");',
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 3 },
        rotation: 180,
        visible: false,
      },
      {
        id: "prop-1",
        definition: "prop",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
      },
    ],
  });

  await openMission(page, "/?paused", { mission: animMission, seed: 1 });
  const beforeAnim = await readCanvasPixels(page);

  // Advancing 31 steps in one batch still evaluates the clip from its event step (step 1),
  // landing halfway through the 1 s clip (30/60 s) instead of resetting to 0.
  await page.evaluate(() => window.testHook!.advance(31));
  expect(
    await page.evaluate(() =>
      window.testHook!.log.some(
        (e) => e.kind === "code" && e.text === "did-not-wait",
      ),
    ),
  ).toBe(true);
  const midAnim = await readCanvasPixels(page);
  expect(countDifferentPixels(beforeAnim.data, midAnim.data)).toBeGreaterThan(
    20,
  );

  // While paused, the clip freezes cleanly.
  await page.waitForTimeout(200);
  expect(
    countDifferentPixels(midAnim.data, (await readCanvasPixels(page)).data),
  ).toBe(0);

  // After the clip completes (35 more steps), it stops and restores the rest pose.
  await page.evaluate(() => window.testHook!.advance(35));
  const afterAnim = await readCanvasPixels(page);
  expect(countDifferentPixels(beforeAnim.data, afterAnim.data)).toBe(0);
});

test("a sound named dynamically in Object Code loads on first use and plays at the object's position", async ({
  page,
}) => {
  const dynamicSoundMission = makeCustomMission({
    id: "77777777-8888-4777-8777-777777777777",
    title: "Dynamic sound",
    goal: "Load a dynamically named sound on first use.",
    definitions: {
      clicker: {
        name: "Clicker",
        parts: {},
        builtIn: {},
        properties: {},
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          '  self.playSound("cl" + "ick");',
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
      },
      {
        id: "clicker-1",
        definition: "clicker",
        position: { x: 3, y: 0, z: -1 },
      },
    ],
  });

  await openMission(page, "/?paused", { mission: dynamicSoundMission });
  await page.locator("canvas").click();
  await page.evaluate(() => window.testHook!.advance(1));

  await expect
    .poll(() => startedSounds(page))
    .toEqual([
      {
        name: "click",
        loop: false,
        position: { x: 3, y: 0, z: -1 },
        object: "clicker-1",
      },
    ]);
});

/** Builds a dark-base glowing fin extending along +Z (like a lamp lens whose base does not reflect cyan). */
async function createBulbGlb(): Promise<Buffer> {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = document
    .createAccessor()
    .setType("VEC3")
    .setArray(
      new Float32Array([
        -0.4, 0.8, 0.2, 0.4, 0.8, 0.2, 0.4, 0.8, 1.6, -0.4, 0.8, 0.2, 0.4, 0.8,
        1.6, -0.4, 0.8, 1.6,
      ]),
    )
    .setBuffer(buffer);
  const material = document
    .createMaterial()
    .setBaseColorFactor([0.05, 0.05, 0.05, 1])
    .setMetallicFactor(0)
    .setRoughnessFactor(0.9)
    .setEmissiveFactor([0, 0.85, 0.85])
    .setDoubleSided(true);
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", positions)
    .setMaterial(material);
  const mesh = document.createMesh("BulbMesh").addPrimitive(primitive);
  const node = document.createNode("Bulb").setMesh(mesh);
  document.createScene().addChild(node);
  return Buffer.from(await new NodeIO().writeBinary(document));
}

function makeLitPartDefinition(
  model: string | null,
  y: number,
  strength: number,
  color: string,
  range: number,
) {
  return {
    name: "Lamp",
    parts: {
      bulb: {
        position: { x: 0, y, z: 0 },
        rotation: 0,
        model,
        shapes: [],
        blocks: false,
        blocksView: false,
        walkable: false,
        routesLeadThrough: false,
        floorType: null,
        light: { color, strength, range, flashing: false },
      },
    },
    builtIn: {},
    properties: {},
    actions: {},
    code: [],
  };
}

test("when many Parts are lit at once, lights beyond the real PointLight pool still glow in their color", async ({
  page,
}) => {
  const bulbGlb = await createBulbGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: bulbGlb,
    }),
  );

  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  // Place 16 lit Parts: strong blue ones fill the surrounding light budget while weaker red ones
  // still glow brightly in their own color.
  const objects: Record<string, unknown>[] = [
    {
      id: "android-1",
      definition: "android",
      position: { x: 0, y: 0, z: 3 },
      rotation: 180,
      visible: false,
    },
  ];
  for (let i = 0; i < 14; i++) {
    objects.push({
      id: `bright-${i}`,
      definition: "brightLamp",
      position: { x: -3.25 + i * 0.5, y: 0, z: -2.5 },
    });
  }
  objects.push(
    { id: "dim-1", definition: "dimLamp", position: { x: -2, y: 0, z: 2 } },
    { id: "dim-2", definition: "dimLamp", position: { x: 2, y: 0, z: 2 } },
  );

  const crowdedMission = makeCustomMission({
    id: "66666666-6666-4666-8666-666666666666",
    title: "Many lights",
    goal: "Check glow with many active lights.",
    definitions: {
      brightLamp: makeLitPartDefinition(null, 1.5, 4, "#0055ff", 4),
      dimLamp: makeLitPartDefinition("supply-crate", 0, 1, "#ff1100", 4),
    },
    objects,
  });

  await openMission(page, "/?paused", { mission: crowdedMission, seed: 1 });
  const frame = await readCanvasPixels(page);

  // Even among many brighter lights, dim-2's glowing bulb shines red (not its default cyan).
  const dimBulbSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 2, y: 0.8, z: 2.9 }),
  );
  const dimBulbRgb = averageRgbNear(frame, dimBulbSpot, dpr, 10);
  expect(dimBulbRgb.r).toBeGreaterThan(dimBulbRgb.b + 100);
  expect(dimBulbRgb.r).toBeGreaterThan(dimBulbRgb.g + 70);

  // Meanwhile, bright lamps visibly light the floor around them blue.
  const brightFloorSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0, y: 0, z: -1.3 }),
  );
  const brightFloorRgb = averageRgbNear(frame, brightFloorSpot, dpr, 12);
  expect(brightFloorRgb.b).toBeGreaterThan(brightFloorRgb.r + 40);
});

test("switching between Missions and returning to the list repeatedly works cleanly with no console or WebGL errors", async ({
  page,
}) => {
  await page.goto("/?paused");
  await page.waitForFunction(() => Boolean(window.testHook));

  await page.evaluate(() => {
    const canvas = document.querySelector("canvas")!;
    canvas.addEventListener("webglcontextlost", () => {
      console.error("WebGL context lost");
    });
  });

  const missionSequence = [
    "Station yard",
    "Automatic door",
    "Alarm beacon",
    "Station yard",
  ];

  for (const title of missionSequence) {
    await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
    await page.waitForFunction(() => window.testHook?.ready === true);
    await page.evaluate(() => window.testHook!.advance(5));

    const frame = await readCanvasPixels(page);
    expect(frame.width).toBeGreaterThan(0);
    expect(frame.height).toBeGreaterThan(0);
    expect(frame.data.some((channel) => channel !== 0)).toBe(true);

    // Restart keeps models alive for the current Mission.
    await restart(page);
    await page.evaluate(() => window.testHook!.advance(2));

    await page.getByRole("button", { name: "Back to the list" }).click();
    await page.waitForFunction(() => window.testHook?.view === "list");
    await expect(page.locator("canvas")).toBeHidden();
  }

  // Switching directly from one Mission to another also disposes cleanly.
  await page.evaluate(async () => {
    await window.testHook!.startMission("Station yard", { seed: 1 });
  });
  await page.waitForFunction(() => window.testHook?.ready === true);
  await page.evaluate(async () => {
    await window.testHook!.startMission("Automatic door", { seed: 1 });
  });
  await page.waitForFunction(() => window.testHook?.ready === true);
  const finalFrame = await readCanvasPixels(page);
  expect(finalFrame.data.some((channel) => channel !== 0)).toBe(true);
});

test("viewport resizing updates both drawing and toScreen accurately, including when starting from a hidden canvas", async ({
  page,
}) => {
  const bulbGlb = await createBulbGlb();
  await page.route("**/supply-crate*.glb", (route) =>
    route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: bulbGlb,
    }),
  );

  // Start on the Mission list where the canvas is hidden, then resize before starting a Mission.
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto("/?paused");
  await page.waitForFunction(() => Boolean(window.testHook));
  await expect(page.locator("canvas")).toBeHidden();

  await page.setViewportSize({ width: 480, height: 300 });
  const beaconMission = makeCustomMission({
    id: "77777777-7777-4777-8777-777777777777",
    title: "Viewport resize check",
    goal: "Check drawing and toScreen across viewport resizes.",
    definitions: {
      redLamp: makeLitPartDefinition("supply-crate", 0, 2, "#ff1100", 4),
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        visible: false,
      },
      {
        id: "lamp-1",
        definition: "redLamp",
        position: { x: 2, y: 0, z: -2 },
      },
    ],
  });

  await page.evaluate(async (mission) => {
    await window.testHook!.startMission(mission, { seed: 1 });
  }, beaconMission);
  await page.waitForFunction(() => window.testHook?.ready === true);

  const dpr = await page.evaluate(() => window.devicePixelRatio);
  const sizes = [
    { width: 480, height: 300 },
    { width: 640, height: 320 },
    { width: 300, height: 360 },
  ];

  for (const { width, height } of sizes) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas")!;
          return { width: canvas.clientWidth, height: canvas.clientHeight };
        }),
      )
      .toEqual({ width, height });

    await page.evaluate(() => window.testHook!.advance(0));
    const frame = await readCanvasPixels(page);
    expect(frame.width).toBe(Math.round(width * dpr));
    expect(frame.height).toBe(Math.round(height * dpr));

    const [centerSpot, bulbSpot] = await page.evaluate(() => [
      window.testHook!.toScreen({ x: 0, y: 0, z: 0 }),
      window.testHook!.toScreen({ x: 2, y: 0.8, z: -2 }),
    ]);
    expect(centerSpot.x).toBeCloseTo(width / 2, 0);
    expect(bulbSpot.x).toBeGreaterThan(centerSpot.x);

    const bulbRgb = averageRgbNear(frame, bulbSpot, dpr, 10);
    expect(bulbRgb.r).toBeGreaterThan(bulbRgb.b + 100);
    expect(bulbRgb.r).toBeGreaterThan(bulbRgb.g + 70);
  }
});

const NEUTRAL_FLOOR_LIGHT = {
  surroundings: { color: "#ffffff", strength: 1.4 },
  main: {
    direction: { x: 0, y: -1, z: 0 },
    color: "#ffffff",
    strength: 1.0,
  },
};

function rgbWarmth(rgb: { r: number; g: number; b: number }): number {
  return rgb.r - rgb.b;
}

function rgbLuma(rgb: { r: number; g: number; b: number }): number {
  return (rgb.r + rgb.g + rgb.b) / 3;
}

test("shows all three Floor Types and 90-degree turned tiles at the right places, with nothing outside bounds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 640 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  const floorMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888881",
    title: "Floor showcase",
    bounds: { minX: -3, minZ: -3, maxX: 3, maxZ: 3 },
    light: NEUTRAL_FLOOR_LIGHT,
    floor: {
      type: "metal-plate",
      tiles: [
        // Distinct 2x2 patches for carpet and grating to compare Floor Types cleanly.
        { x: -2, z: -2, type: "carpet", rotation: 0 },
        { x: -1, z: -2, type: "carpet", rotation: 0 },
        { x: -2, z: -1, type: "carpet", rotation: 0 },
        { x: -1, z: -1, type: "carpet", rotation: 0 },
        { x: 1, z: -2, type: "grating", rotation: 0 },
        { x: 2, z: -2, type: "grating", rotation: 0 },
        { x: 1, z: -1, type: "grating", rotation: 0 },
        { x: 2, z: -1, type: "grating", rotation: 0 },
        // Four rotated metal-plate tiles (0 -> +Z, 90 -> +X, 180 -> -Z, 270 -> -X).
        { x: -2, z: 1, type: "metal-plate", rotation: 0 },
        { x: -1, z: 1, type: "metal-plate", rotation: 90 },
        { x: 0, z: 1, type: "metal-plate", rotation: 180 },
        { x: 1, z: 1, type: "metal-plate", rotation: 270 },
        // Out-of-bounds tiles must never appear.
        { x: -4, z: 0, type: "carpet", rotation: 0 },
        { x: 3, z: 0, type: "carpet", rotation: 0 },
      ],
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        visible: false,
      },
    ],
  });

  await openMission(page, "/?paused", { mission: floorMission });
  const frame = await readCanvasPixels(page);

  const sampleAt = async (x: number, z: number, radius = 8) => {
    const point = await page.evaluate((pos) => window.testHook!.toScreen(pos), {
      x,
      y: 0,
      z,
    });
    return averageRgbNear(frame, point, dpr, radius);
  };

  // Carpet is warm (R > B), metal-plate center is cool steel (B > R), grating is darker than metal-plate.
  const carpetRgb = await sampleAt(-1.5, -1.5, 10);
  const metalRgb = await sampleAt(0.5, -0.5, 10);
  const gratingRgb = await sampleAt(1.5, -1.5, 10);
  expect(carpetRgb.r).toBeGreaterThan(carpetRgb.b + 12);
  expect(metalRgb.b).toBeGreaterThan(metalRgb.r + 4);
  expect(rgbLuma(gratingRgb)).toBeLessThan(rgbLuma(metalRgb) - 18);

  // Check each rotated metal-plate tile's rust-orange accent edge (0 -> +Z, 90 -> +X, 180 -> -Z, 270 -> -X).
  const rotatedTiles: readonly {
    readonly x: number;
    readonly z: number;
    readonly expectedEdge: "posZ" | "posX" | "negZ" | "negX";
  }[] = [
    { x: -2, z: 1, expectedEdge: "posZ" },
    { x: -1, z: 1, expectedEdge: "posX" },
    { x: 0, z: 1, expectedEdge: "negZ" },
    { x: 1, z: 1, expectedEdge: "negX" },
  ];
  for (const tile of rotatedTiles) {
    const cx = tile.x + 0.5;
    const cz = tile.z + 0.5;
    const edges = {
      posZ: await sampleAt(cx, cz + 0.43, 3),
      posX: await sampleAt(cx + 0.43, cz, 3),
      negZ: await sampleAt(cx, cz - 0.43, 3),
      negX: await sampleAt(cx - 0.43, cz, 3),
    };
    const expectedWarmth = rgbWarmth(edges[tile.expectedEdge]);
    for (const [edgeName, rgb] of Object.entries(edges)) {
      if (edgeName === tile.expectedEdge) continue;
      expect(
        expectedWarmth,
        `tile (${tile.x}, ${tile.z}) ${tile.expectedEdge} should be warmer than ${edgeName}`,
      ).toBeGreaterThan(rgbWarmth(rgb) + 15);
    }
  }

  // Outside bounds shows only the dark background, even where out-of-bounds tiles were declared.
  const outsideLeft = await sampleAt(-3.6, 0.5, 6);
  const outsideRight = await sampleAt(3.6, 0.5, 6);
  expect(outsideLeft.r).toBeLessThan(25);
  expect(outsideLeft.g).toBeLessThan(30);
  expect(outsideLeft.b).toBeLessThan(35);
  expect(outsideRight.r).toBeLessThan(25);
  expect(outsideRight.g).toBeLessThan(30);
  expect(outsideRight.b).toBeLessThan(35);
});

test("falls back to the Mission basic Floor Type or metal plate when a Floor Type is missing, and logs it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  // Missing Floor Type on a tile -> falls back to the basic Floor Type (carpet) and is logged.
  const missingTileMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888882",
    title: "Missing tile floor type",
    bounds: { minX: -2, minZ: -2, maxX: 2, maxZ: 2 },
    light: NEUTRAL_FLOOR_LIGHT,
    floor: {
      type: "carpet",
      tiles: [{ x: 0, z: 0, type: "obsidian", rotation: 0 }],
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        visible: false,
      },
    ],
  });
  await openMission(page, "/?paused", { mission: missingTileMission });
  const tileWarnings = await page.evaluate(() =>
    window.testHook!.log.filter((entry) => entry.kind === "warning"),
  );
  expect(tileWarnings.some((entry) => entry.text.includes("obsidian"))).toBe(
    true,
  );
  const carpetFrame = await readCanvasPixels(page);
  const fallbackTilePoint = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0.5, y: 0, z: 0.5 }),
  );
  const fallbackToCarpetRgb = averageRgbNear(
    carpetFrame,
    fallbackTilePoint,
    dpr,
    8,
  );
  expect(fallbackToCarpetRgb.r).toBeGreaterThan(fallbackToCarpetRgb.b + 12);

  // Missing basic type -> falls back to metal-plate and logs both missing types.
  const missingBaseMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888883",
    title: "Missing basic floor type",
    bounds: { minX: -2, minZ: -2, maxX: 2, maxZ: 2 },
    light: NEUTRAL_FLOOR_LIGHT,
    floor: {
      type: "obsidian",
      tiles: [{ x: 0, z: 0, type: "marble", rotation: 0 }],
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        visible: false,
      },
    ],
  });
  await page.evaluate(async (mission) => {
    await window.testHook!.startMission(mission, { seed: 1 });
  }, missingBaseMission);
  await page.waitForFunction(() => window.testHook?.ready === true);
  const baseWarnings = await page.evaluate(() =>
    window.testHook!.log.filter((entry) => entry.kind === "warning"),
  );
  expect(baseWarnings.some((entry) => entry.text.includes("obsidian"))).toBe(
    true,
  );
  expect(baseWarnings.some((entry) => entry.text.includes("marble"))).toBe(
    true,
  );
  const metalFrame = await readCanvasPixels(page);
  const fallbackMetalPoint = await page.evaluate(() =>
    window.testHook!.toScreen({ x: 0.5, y: 0, z: 0.4 }),
  );
  const fallbackToMetalRgb = averageRgbNear(
    metalFrame,
    fallbackMetalPoint,
    dpr,
    8,
  );
  expect(fallbackToMetalRgb.b).toBeGreaterThan(fallbackToMetalRgb.r + 4);
});

test("two Missions with different light and background sound differ, also when switching on one page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  const crateDef = {
    crate: {
      name: "Crate",
      parts: {
        body: {
          position: { x: 0, y: 0, z: 0 },
          rotation: 0,
          model: "supply-crate",
          shapes: [],
          blocks: false,
          blocksView: false,
          walkable: false,
          routesLeadThrough: false,
          floorType: null,
          light: null,
        },
      },
      builtIn: {},
      properties: {},
      actions: {},
      code: [],
    },
  };
  const sharedObjects = [
    {
      id: "android-1",
      definition: "android",
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      visible: false,
    },
    {
      id: "crate-1",
      definition: "crate",
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
    },
  ];
  const warmMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888884",
    title: "Warm bay",
    backgroundSound: "station-hum",
    light: {
      surroundings: { color: "#ff2200", strength: 0.45 },
      main: {
        // Light travels toward +X, so the crate casts its shadow onto +X.
        direction: { x: 2, y: -1, z: 0 },
        color: "#ff3300",
        strength: 2.8,
      },
    },
    definitions: crateDef,
    objects: sharedObjects,
  });
  const coldMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888885",
    title: "Cold bay",
    backgroundSound: "siren",
    light: {
      surroundings: { color: "#1155ff", strength: 0.7 },
      main: {
        // Light travels toward -X, so the crate casts its shadow onto -X.
        direction: { x: -2, y: -1, z: 0 },
        color: "#3388ff",
        strength: 2.2,
      },
    },
    definitions: crateDef,
    objects: sharedObjects,
  });
  const { light: _omittedLight, ...silentDefaultLightMission } =
    makeCustomMission({
      id: "88888888-8888-4888-8888-888888888886",
      title: "Silent default night",
      definitions: crateDef,
      objects: sharedObjects,
    });

  await openMission(page, "/?paused", { mission: warmMission });
  await page.evaluate(() => {
    document.documentElement.dataset["pageMarker"] = "same-page";
  });
  // Unlock Web Audio with a user gesture so background sounds play.
  await page.keyboard.press("ArrowRight");

  expect(await activeSounds(page)).toEqual([
    { name: "station-hum", loop: true },
  ]);
  const [litPoint, posXShadowPoint, negXShadowPoint] = await page.evaluate(
    () => [
      window.testHook!.toScreen({ x: 0.5, y: 0, z: 2.4 }),
      window.testHook!.toScreen({ x: 1.4, y: 0, z: 0 }),
      window.testHook!.toScreen({ x: -1.4, y: 0, z: 0 }),
    ],
  );
  const warmFrame = await readCanvasPixels(page);
  const warmRgb = averageRgbNear(warmFrame, litPoint, dpr);
  expect(warmRgb.r).toBeGreaterThan(warmRgb.b + 35);
  // Shadow falls on +X side when main light shines toward +X.
  expect(
    rgbLuma(averageRgbNear(warmFrame, posXShadowPoint, dpr, 8)),
  ).toBeLessThan(
    rgbLuma(averageRgbNear(warmFrame, negXShadowPoint, dpr, 8)) - 10,
  );

  // Switch on the same page to the cold Mission with opposite light direction and a different background sound.
  await page.evaluate(async (mission) => {
    await window.testHook!.startMission(mission, { seed: 2 });
  }, coldMission);
  await page.waitForFunction(() => window.testHook?.ready === true);
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await activeSounds(page)).toEqual([{ name: "siren", loop: true }]);
  const coldFrame = await readCanvasPixels(page);
  const coldRgb = averageRgbNear(coldFrame, litPoint, dpr);
  expect(coldRgb.b).toBeGreaterThan(coldRgb.r + 35);
  // Shadow now falls on -X side when main light shines toward -X.
  expect(
    rgbLuma(averageRgbNear(coldFrame, negXShadowPoint, dpr, 8)),
  ).toBeLessThan(
    rgbLuma(averageRgbNear(coldFrame, posXShadowPoint, dpr, 8)) - 10,
  );

  // Switch on the same page to a Mission with no background sound and default night light.
  await page.evaluate(async (mission) => {
    await window.testHook!.startMission(mission, { seed: 3 });
  }, silentDefaultLightMission);
  await page.waitForFunction(() => window.testHook?.ready === true);
  expect(
    await page.evaluate(() => document.documentElement.dataset["pageMarker"]),
  ).toBe("same-page");
  expect(await activeSounds(page)).toEqual([]);
  const defaultRgb = averageRgbNear(
    await readCanvasPixels(page),
    litPoint,
    dpr,
  );
  // Default night look is muted blue-grey, far less saturated blue than the cold Mission.
  expect(defaultRgb.b).toBeLessThan(coldRgb.b - 25);
  expect(defaultRgb.b - defaultRgb.r).toBeLessThan(coldRgb.b - coldRgb.r - 30);
});

test("renders a 100 x 100 m floor cleanly in the browser", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  const largeMission = makeCustomMission({
    id: "88888888-8888-4888-8888-888888888887",
    title: "Large deck",
    bounds: { minX: 0, minZ: 0, maxX: 100, maxZ: 100 },
    light: NEUTRAL_FLOOR_LIGHT,
    floor: {
      type: "metal-plate",
      tiles: [
        { x: 50, z: 50, type: "carpet", rotation: 0 },
        { x: 51, z: 50, type: "grating", rotation: 90 },
      ],
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 50, y: 0, z: 50 },
        rotation: 0,
        visible: false,
      },
    ],
  });

  await openMission(page, "/?paused", { mission: largeMission });
  const frame = await readCanvasPixels(page);
  const [carpetPoint, gratingPoint] = await page.evaluate(() => [
    window.testHook!.toScreen({ x: 50.5, y: 0, z: 50.5 }),
    window.testHook!.toScreen({ x: 51.5, y: 0, z: 50.5 }),
  ]);
  const carpetRgb = averageRgbNear(frame, carpetPoint, dpr, 8);
  const gratingRgb = averageRgbNear(frame, gratingPoint, dpr, 8);
  expect(carpetRgb.r).toBeGreaterThan(carpetRgb.b + 10);
  expect(rgbLuma(gratingRgb)).toBeLessThan(rgbLuma(carpetRgb) - 10);
});

test("renders and runs all eight ready-made Object Definitions cleanly in the browser", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 640 });
  const dpr = await page.evaluate(() => window.devicePixelRatio);

  const showcaseMission = makeCustomMission({
    id: "99999999-9999-4999-8999-999999999991",
    title: "Ready-made showcase",
    goal: "Show all eight ready-made Object Definitions.",
    definitions: {
      ...copyReadyMadeDefinitions(),
      director: {
        name: "Director",
        parts: {},
        builtIn: {},
        properties: { button: { type: "reference", default: null } },
        actions: {},
        code: [
          "on(MISSION_STARTED, () => {",
          "  behave(async () => {",
          "    await wait(0.2);",
          '    self.button.call("press");',
          "    await wait(1.5);",
          '    send("alarm");',
          "    await wait(0.6);",
          '    send("alarm over");',
          "  });",
          "});",
        ],
      },
    },
    objects: [
      {
        id: "android-1",
        definition: "android",
        position: { x: 0, y: 0, z: 2.5 },
        rotation: 180,
      },
      // Continuous front bulkhead showcasing wall-1m, sliding-door, wall-2m, three-leaf-door, wall-4m.
      {
        id: "wall-left",
        definition: "wall-1m",
        position: { x: -5.5, y: 0, z: -2 },
        rotation: 0,
      },
      {
        id: "door-single",
        definition: "sliding-door",
        position: { x: -4, y: 0, z: -2 },
        rotation: 0,
        properties: { opener: "btn-main", staysOpen: 3 },
      },
      {
        id: "wall-mid",
        definition: "wall-2m",
        position: { x: -2, y: 0, z: -2 },
        rotation: 0,
      },
      {
        id: "door-triple",
        definition: "three-leaf-door",
        position: { x: 0, y: 0, z: -2 },
        rotation: 0,
        properties: { opener: "btn-main", staysOpen: 3 },
      },
      {
        id: "wall-right",
        definition: "wall-4m",
        position: { x: 3, y: 0, z: -2 },
        rotation: 0,
      },
      // Fixtures mounted on the front (+Z) face of the wall.
      {
        id: "btn-main",
        definition: "button",
        position: { x: -2.4, y: 1.2, z: -1.78 },
        rotation: 0,
      },
      {
        id: "siren-main",
        definition: "siren",
        position: { x: -1.6, y: 2.4, z: -1.7 },
        rotation: 0,
      },
      {
        id: "lamp-main",
        definition: "light",
        position: { x: 2.2, y: 2.35, z: -1.74 },
        rotation: 0,
      },
      {
        id: "director-1",
        definition: "director",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        properties: { button: "btn-main" },
      },
    ],
  });

  await openMission(page, "/?paused", { mission: showcaseMission, seed: 1 });
  // Unlock Web Audio so sound starts are recorded.
  await page.keyboard.press("ArrowRight");

  const initialLog = await page.evaluate(() => window.testHook!.log);
  expect(
    initialLog.filter((e) => e.kind === "warning" || e.kind === "error"),
  ).toEqual([]);

  const initialFrame = await readCanvasPixels(page);
  const doorSpot = await page.evaluate(() =>
    window.testHook!.toScreen({ x: -4, y: 1.1, z: -2 }),
  );
  const closedDoorRgb = averageRgbNear(initialFrame, doorSpot, dpr, 10);

  // Advance through button press (0.2 s) + sliding door opening (1 s).
  await page.evaluate(() => window.testHook!.advance(85));
  const openState = await page.evaluate(() => window.testHook!.state!);
  const singleDoor = openState.objects.find((o) => o.id === "door-single");
  expect(singleDoor?.parts["leaf"]?.position.x).toBeCloseTo(1.6, 4);

  const openFrame = await readCanvasPixels(page);
  const openDoorRgb = averageRgbNear(openFrame, doorSpot, dpr, 10);
  const rgbDiff =
    Math.abs(openDoorRgb.r - closedDoorRgb.r) +
    Math.abs(openDoorRgb.g - closedDoorRgb.g) +
    Math.abs(openDoorRgb.b - closedDoorRgb.b);
  expect(rgbDiff).toBeGreaterThan(15);

  // Advance into the alarm phase: siren flashes & sounds, both doors lock and close.
  await page.evaluate(() => window.testHook!.advance(30));
  const alarmState = await page.evaluate(() => window.testHook!.state!);
  const siren = alarmState.objects.find((o) => o.id === "siren-main");
  expect(siren?.sound).toBe("siren");
  expect(siren?.parts["lamp"]?.light?.flashing).toBe(true);
  expect(await activeSounds(page)).toContainEqual({
    name: "siren",
    loop: true,
    object: "siren-main",
    position: { x: -1.6, y: 2.4, z: -1.7 },
  });
  const sounds = await startedSounds(page);
  expect(
    sounds.some((s) => s.name === "click" && s.object === "btn-main"),
  ).toBe(true);
  expect(
    sounds.some((s) => s.name === "door-sound" && s.object === "door-single"),
  ).toBe(true);
  expect(
    sounds.some((s) => s.name === "door-sound" && s.object === "door-triple"),
  ).toBe(true);

  // Advance past "alarm over": siren stops sounding and flashing.
  await page.evaluate(() => window.testHook!.advance(50));
  const afterAlarm = await page.evaluate(() => window.testHook!.state!);
  const quietSiren = afterAlarm.objects.find((o) => o.id === "siren-main");
  expect(quietSiren?.sound).toBeNull();
  expect(quietSiren?.parts["lamp"]?.light).toBeNull();

  const finalLog = await page.evaluate(() => window.testHook!.log);
  expect(
    finalLog.filter((e) => e.kind === "warning" || e.kind === "error"),
  ).toEqual([]);
});
