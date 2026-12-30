import sharp from "sharp";
import { describe, expect } from "vitest";
import { test } from "./asset-project.ts";

const createPng = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#b7410e" } })
    .png()
    .toBuffer();

describe("preparing an image", { concurrent: true }, () => {
  test.for<[string, [number, number], string[], [number, number]]>([
    ["shrinks a large image", [2048, 1024], [], [1024, 512]],
    ["shrinks it to a chosen size", [1000, 2000], ["--size=500"], [250, 500]],
    ["never enlarges a small one", [300, 200], [], [300, 200]],
  ])(
    "%s and saves it as WebP",
    async ([, [width, height], options, expected], { project }) => {
      project.write("raw/crate.png", await createPng(width, height));
      const { status, output } = await project.run(
        "prepare-image",
        "raw/crate.png",
        "assets/crate/reference.webp",
        ...options,
      );
      expect(output).toContain("assets/crate/reference.webp written");
      expect(status).toBe(0);

      const image = await sharp(
        project.path("assets/crate/reference.webp"),
      ).metadata();
      expect(image.format).toBe("webp");
      expect([image.width, image.height]).toEqual(expected);
    },
  );

  test.for<[string, string[], string]>([
    ["another format", ["raw.webp", "crate.png"], "must end with .webp"],
    ["its own source", ["raw.webp", "./raw.webp"], "it would overwrite"],
    ["a size of 0", ["raw.webp", "crate.webp", "--size=0"], "--size must be"],
    ["a missing file", ["none.png", "crate.webp"], "none.png"],
  ])("refuses %s", async ([, args, message], { project }) => {
    project.write("raw.webp", await createPng(10, 10));
    const { status, output } = await project.run("prepare-image", ...args);
    expect(output).toContain(message);
    expect(status).toBe(1);
  });
});
