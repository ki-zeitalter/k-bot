import { test as base, expect, type Page } from "@playwright/test";
import { build } from "vite";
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
  expect(released.z).toBe(0);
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
  expect((await objectPosition(page)).x).toBeCloseTo(4);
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
  expect(resumed.z).toBe(0);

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

  // Holding ShiftLeft with ArrowRight runs at 8 units per second.
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect((await objectPosition(page)).x).toBeCloseTo(4);

  // Releasing ShiftLeft while ArrowRight stays held returns to 4 units per second.
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect((await objectPosition(page)).x).toBeCloseTo(6);

  // ShiftRight also runs.
  await page.keyboard.down("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(15));
  expect((await objectPosition(page)).x).toBeCloseTo(8);

  // Holding both Shift keys and releasing one keeps running.
  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ShiftLeft");
  await page.keyboard.up("ShiftLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect((await objectPosition(page)).x).toBeCloseTo(4);

  // Releasing the other Shift key returns to normal speed.
  await page.keyboard.up("ShiftRight");
  await page.evaluate(() => window.testHook!.advance(30));
  expect((await objectPosition(page)).x).toBeCloseTo(2);

  // Losing focus clears Shift as well as movement keys.
  await page.keyboard.down("ShiftLeft");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.testHook!.advance(30));
  expect((await objectPosition(page)).x).toBeCloseTo(0);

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
