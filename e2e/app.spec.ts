import { test as base, expect, type Page } from "@playwright/test";
import { build } from "vite";
import type { Position } from "../src/simulation/index.ts";
import { serveBuild, TEST_BUILD } from "./serve.ts";

const test = base.extend<{ consoleErrors: void }, { appUrl: string }>({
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
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await use();
      expect(errors, "errors in the browser console").toEqual([]);
    },
    { auto: true },
  ],
});

const objectPosition = (page: Page) =>
  page.evaluate(() => window.testHook!.state.object);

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
      await page.goto("/?paused");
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
  await page.goto("/?paused");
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
  await page.goto("/?paused");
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
  await page.goto("/?paused");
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
  await page.goto("/");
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
  await page.goto("/");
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
  await page.goto("/?paused");
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(200);
  expect(await objectPosition(page)).toEqual({ x: 0, y: 0, z: 0 });
});

test("pressing Space jumps and lands, and holding Space gives only one jump", async ({
  page,
}) => {
  await page.goto("/?paused");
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
  await page.goto("/?paused");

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
  await page.goto("/?paused");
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
  await page.goto("/?paused");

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

test("the canvas is not blank", async ({ page }) => {
  await page.goto("/");
  const colors = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        // WebGL pixels can only be read in the same frame, after the app has drawn it.
        requestAnimationFrame(() => {
          const canvas = document.querySelector("canvas")!;
          const copy = new OffscreenCanvas(canvas.width, canvas.height);
          const context = copy.getContext("2d")!;
          context.drawImage(canvas, 0, 0);
          const { data } = context.getImageData(0, 0, copy.width, copy.height);
          resolve(new Set(new Uint32Array(data.buffer)).size);
        });
      }),
  );
  // An empty canvas, or one with only the background, has a single color.
  expect(colors).toBeGreaterThan(1);
});

test("the normal build does not contain the test hook", async ({
  page,
}, testInfo) => {
  const outDir = testInfo.outputPath("normal-build");
  await build({ logLevel: "error", build: { outDir } });
  const app = await serveBuild(outDir);
  try {
    await page.goto(app.url);
    await expect(page.locator("canvas")).toBeVisible();
    expect(await page.evaluate(() => "testHook" in window)).toBe(false);
  } finally {
    await app.close();
  }
});

test("credits can be opened and closed from the game and work with no assets", async ({
  page,
}) => {
  await page.goto("/");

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
  await expect(dialog).toContainText(/no assets/i);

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
  await page.goto("/?paused");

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
  expect(await dialog.isVisible()).toBe(false);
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
