import { NodeIO } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  type EmissiveStrength,
} from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { describe, expect } from "vitest";
import sharp from "sharp";
import { Box3, Matrix4, Vector3 } from "three";
import { test } from "./asset-project.ts";
import { findTip, loadModel, pose } from "./loaded-models.ts";
import {
  createModel,
  createStripes,
  editDescription,
  readDescription,
  type ModelOptions,
} from "./synthetic-models.ts";

const CRATE = {
  title: "Supply crate",
  kind: "model",
  origin: "handmade",
  author: "octocat",
  licence: "CC BY-NC-SA 4.0",
};

async function openModel(path: string) {
  await MeshoptDecoder.ready;
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
    .read(path);
}

/** What is in the file, beside what the game sees. */
async function readModel(path: string) {
  const model = await openModel(path);
  const root = model.getRoot();
  const primitives = root.listMeshes().flatMap((mesh) => mesh.listPrimitives());
  return {
    extensions: root.listExtensionsUsed().map((used) => used.extensionName),
    textures: root.listTextures().map((texture) => ({
      type: texture.getMimeType(),
      size: texture.getSize(),
    })),
    indices: primitives.map(
      (primitive) => primitive.getIndices()?.getCount() ?? 0,
    ),
    attributes: primitives.flatMap((primitive) => primitive.listSemantics()),
  };
}

const countTriangles = ({ indices }: { indices: number[] }) =>
  indices.reduce((sum, count) => sum + count / 3, 0);

/** As generators paint them */
const CYAN = "#5fe6ee";
const AMBER = "#ffc04d";
/** The middle of an amber light */
const YELLOW = "#fef523";
const DARK_AMBER = "#99640f";
const RUST = "#c8602c";
const GREY = "#7d868c";
const WHITE = "#f4f4f2";

/** What glows in the file: one colour for each stripe of the texture, taken from its middle. */
async function readGlow(path: string, stripes: number) {
  const model = await openModel(path);
  const [material] = model.getRoot().listMaterials();
  const image = material?.getEmissiveTexture()?.getImage();
  if (!material || !image) return undefined;
  const { data, info } = await sharp(image)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const colours = Array.from({ length: stripes }, (_, stripe) => {
    const column = Math.floor(((stripe + 0.5) * info.width) / stripes);
    const row = Math.floor(info.height / 2);
    const start = (row * info.width + column) * info.channels;
    return [...data.subarray(start, start + 3)];
  });
  const strength = material.getExtension<EmissiveStrength>(
    "KHR_materials_emissive_strength",
  );
  return {
    colours,
    factor: material.getEmissiveFactor(),
    strength: strength?.getEmissiveStrength() ?? 1,
  };
}

/** Which stripes glow */
const listLit = (glow: Awaited<ReturnType<typeof readGlow>>) =>
  glow?.colours.map((colour) => Math.max(...colour) > 100);

describe("the check of models", { concurrent: true }, () => {
  test.for<[string, ModelOptions]>([
    ["stands on the origin", {}],
    [
      "has just under 15,000 triangles and a skeleton",
      { cells: 43, rigged: true },
    ],
    ["has a texture of 1024 pixels", { texture: 1024 }],
    ["has all three clips", { clips: ["idle", "walk", "run"] }],
  ])("passes for a model that %s", async ([, options], { project }) => {
    project.write("assets/crate/asset.json", CRATE);
    project.write("assets/crate/crate.glb", await createModel(options));
    await project.run("credits");
    const { status, output } = await project.run("check");
    expect(output).toBe("Assets checked: 1\n");
    expect(status).toBe(0);
  });

  test.for<[string, ModelOptions, string]>([
    [
      "more than 15,000 triangles",
      { cells: 44, rigged: true },
      "15488 triangles, more than 15000",
    ],
    ["a texture over 1024 pixels", { texture: 1025 }, "1025 × 1025 pixels"],
    ["another clip name", { clips: ["walk", "Running"] }, 'clip "Running"'],
    ["the same clip twice", { clips: ["walk", "walk"] }, 'clip "walk"'],
    [
      "more than 4 joints per vertex",
      { rigged: true, jointSets: 2 },
      "more than 4 joints per vertex",
    ],
    ["its centre on the origin", { offset: [0, 0, 0] }, "stand on the origin"],
    ["a gap below it", { offset: [0, 0.3, 0] }, "stand on the origin"],
    ["the origin beside it", { offset: [2, 0.25, 0] }, "stand on the origin"],
    [
      "a skeleton, but not the origin below it",
      { rigged: true, offset: [0, 0, 0] },
      "stand on the origin",
    ],
  ])("fails for a model with %s", async ([, options, message], { project }) => {
    project.write("assets/crate/asset.json", CRATE);
    project.write("assets/crate/crate.glb", await createModel(options));
    await project.run("credits");
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/crate/crate.glb: ");
    expect(output).toContain(message);
    expect(output.trim().split("\n")).toHaveLength(1);
  });

  test("fails for a model that does not load", async ({ project }) => {
    const model = await createModel({ texture: 64 });
    project.write("assets/crate/asset.json", CRATE);
    await project.run("credits");
    for (const broken of [
      "not a model",
      model.slice(0, 1000),
      model.slice(0, -5000),
    ]) {
      project.write("assets/crate/crate.glb", broken);
      const { status, output } = await project.run("check");
      expect(status).toBe(1);
      expect(output).toContain("assets/crate/crate.glb: does not load");
    }
  });

  test.for<[string, () => Promise<Uint8Array>]>([
    [
      "a damaged texture",
      () =>
        createModel({
          texture: 512,
          damage: (image) => image.fill(0, Math.floor(image.length / 2)),
        }),
    ],
    [
      "a texture outside the file",
      async () =>
        editDescription(await createModel({ texture: 64 }), (model) => {
          model["images"] = [{ uri: "../../paint.png" }];
        }),
    ],
    [
      "an extension that the game cannot use",
      async () =>
        editDescription(await createModel(), (model) => {
          model["extensionsUsed"] = ["KHR_materials_pbrSpecularGlossiness"];
        }),
    ],
  ])("fails for a model with %s", async ([, create], { project }) => {
    project.write("assets/crate/asset.json", CRATE);
    project.write("assets/crate/crate.glb", await create());
    const background = "red";
    const image = { width: 8, height: 8, channels: 3, background } as const;
    project.write("paint.png", await sharp({ create: image }).png().toBuffer());
    await project.run("credits");
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/crate/crate.glb: does not load");
    expect(output).not.toContain("    at ");
  });

  test("measures a texture that has a wrong type", async ({ project }) => {
    const options = { texture: 512, imageType: "image/png" };
    project.write("raw.glb", await createModel(options));
    await project.run("prepare", "raw.glb", "crate.glb");
    const { textures } = await readModel(project.path("crate.glb"));
    expect(textures).toEqual([{ type: "image/webp", size: [512, 512] }]);
  });

  test("fails for a model in another format", async ({ project }) => {
    project.write("assets/crate/asset.json", CRATE);
    project.write("assets/crate/crate.fbx", "Kaydara");
    await project.run("credits");
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/crate/crate.fbx: a model must be a GLB");
  });

  test("warns for many triangles without a skeleton", async ({ project }) => {
    project.write("assets/crate/asset.json", CRATE);
    await project.run("credits");
    project.write("assets/crate/crate.glb", await createModel({ cells: 25 }));
    expect((await project.run("check")).output).not.toMatch(/warning/i);

    project.write("assets/crate/crate.glb", await createModel({ cells: 26 }));
    const { status, output } = await project.run("check");
    expect(status).toBe(0);
    expect(output).toMatch(/warning: assets\/crate\/crate\.glb: 5408 tri/i);
  });

  test("accepts exceptions for triangles and textures", async ({ project }) => {
    project.write("assets/crate/asset.json", CRATE);
    const model = await createModel({ cells: 44, rigged: true, texture: 1100 });
    project.write("assets/crate/crate.glb", model);
    await project.run("credits");
    const reason = "Players stand right in front of it";
    const exceptions = ["triangles", "texture size", "file size"].map(
      (limit) => ({ asset: "crate", limit, reason }),
    );
    project.write("assets/exceptions.json", exceptions);
    expect(await project.run("check")).toMatchObject({ status: 0 });

    project.write("assets/exceptions.json", exceptions.slice(1));
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("15488 triangles");
    expect(output).not.toContain("pixels");
  });
});

describe("turning a model for the rigger", { concurrent: true }, () => {
  test("turns the vertices themselves", async ({ project }) => {
    // The wedge points along +X.
    project.write("raw.glb", await createModel({ tangents: true }));
    expect(
      await project.run("turn", "raw.glb", "out/turned.glb", "--turn=-90"),
    ).toMatchObject({ status: 0 });

    const turned = await loadModel(project.path("out/turned.glb"));
    expect(findTip(turned)).toEqual([0, 0.25, 1]);
    expect(turned.size).toEqual([1, 0.5, 2]);
    turned.scene.traverse((object) => {
      expect(object.matrixWorld.equals(new Matrix4())).toBe(true);
    });
  });

  test("keeps the transforms that the model came with", async ({ project }) => {
    // Its node turns it to -Z, so half a turn is missing.
    project.write("raw.glb", await createModel({ nodeTurn: 90 }));
    await project.run("turn", "raw.glb", "turned.glb", "--turn=180");
    const turned = await loadModel(project.path("turned.glb"));
    expect(findTip(turned)).toEqual([0, 0.25, 1]);
  });

  test("refuses a model that already has a skeleton", async ({ project }) => {
    project.write("raw.glb", await createModel({ rigged: true }));
    const args = ["raw.glb", "turned.glb", "--turn=90"];
    const { status, output } = await project.run("turn", ...args);
    expect(status).toBe(1);
    expect(output).toContain("npm run assets:prepare");
    expect(project.has("turned.glb")).toBe(false);
  });

  test("explains how to call it", async ({ project }) => {
    project.write("raw.glb", await createModel());
    for (const args of [
      ["raw.glb", "turned.glb"],
      ["raw.glb", "turned.glb", "--turn=left"],
      ["raw.glb", "--turn=90"],
      ["raw.glb", "turned.gltf", "--turn=90"],
      ["raw.glb", "turned.glb", "--turn=90", "--height=2"],
    ]) {
      const { status, output } = await project.run("turn", ...args);
      expect(status).toBe(1);
      expect(output).toContain("Usage: npm run assets:turn");
    }
  });
});

/** A quarter turn to +Z, twice the size, half a metre up */
const place = ({ x, y, z }: Vector3) => new Vector3(-2 * z, 2 * y + 0.5, 2 * x);

const sizeOf = (vertices: Vector3[]) =>
  new Box3().setFromPoints(vertices).getSize(new Vector3());

describe("preparing a model", { concurrent: true }, () => {
  test("turns, scales and grounds it", async ({ project }) => {
    // The wedge points along +X and is 0.5 high.
    const raw = await createModel({ offset: [3, 1, -2] });
    project.write("raw.glb", raw);
    const args = ["raw.glb", "assets/crate/crate.glb", "--turn=-90"];
    const { status, output } = await project.run(
      "prepare",
      ...args,
      "--height=1",
    );
    expect(status).toBe(0);
    expect(output).toContain("2.00 × 1.00 × 4.00 m");

    const model = await loadModel(project.path("assets/crate/crate.glb"));
    expect(model.size).toEqual([2, 1, 4]);
    expect(findTip(model)).toEqual([0, 0.5, 2]);

    // Without a height, the size stays as it is.
    await project.run("prepare", ...args);
    const { size } = await loadModel(project.path("assets/crate/crate.glb"));
    expect(size).toEqual([1, 0.5, 2]);
  });

  test("simplifies it to the budget and compresses it", async ({ project }) => {
    const raw = await createModel({ cells: 60, texture: 1100 });
    project.write("raw.glb", raw);
    project.write("assets/crate/asset.json", CRATE);
    await project.run("credits");
    const prepare = ["prepare", "raw.glb", "assets/crate/crate.glb"] as const;
    expect(await project.run(...prepare)).toMatchObject({ status: 0 });
    // Neither a problem nor the warning for more than 5,000 triangles
    expect((await project.run("check")).output).toBe("Assets checked: 1\n");

    const model = await readModel(project.path("assets/crate/crate.glb"));
    expect(countTriangles(model)).toBeGreaterThan(4500);
    expect(model.extensions).toContain("EXT_meshopt_compression");
    expect(model.textures).toEqual([
      { type: "image/webp", size: [1024, 1024] },
    ]);

    await project.run(...prepare, "--triangles=1000");
    const small = await readModel(project.path("assets/crate/crate.glb"));
    expect(countTriangles(small)).toBeLessThanOrEqual(1000);
    expect(countTriangles(small)).toBeGreaterThan(900);
  });

  test("simplifies a model with hard edges", async ({ project }) => {
    project.write("raw.glb", await createModel({ cells: 30, flat: true }));
    const { status } = await project.run("prepare", "raw.glb", "crate.glb");
    expect(status).toBe(0);
    const model = await readModel(project.path("crate.glb"));
    expect(countTriangles(model)).toBeLessThanOrEqual(5000);
    expect(countTriangles(model)).toBeGreaterThan(4000);
    const { size } = await loadModel(project.path("crate.glb"));
    expect(size).toEqual([2, 0.5, 1]);
  });

  test("converts materials that the game cannot use", async ({ project }) => {
    const name = "KHR_materials_pbrSpecularGlossiness";
    const raw = editDescription(await createModel(), (model) => {
      model["extensionsUsed"] = [name];
      model["materials"][0].extensions = {
        [name]: { diffuseFactor: [1, 0, 0, 1] },
      };
    });
    project.write("raw.glb", raw);
    await project.run("prepare", "raw.glb", "crate.glb");
    const { extensions } = await readModel(project.path("crate.glb"));
    expect(extensions).not.toContain(name);
    const { scene } = await loadModel(project.path("crate.glb"));
    expect(JSON.stringify(scene.toJSON())).toContain('"color":16711680');
  });

  test("never writes over a raw model", async ({ project }) => {
    project.write("raw.glb", await createModel({ clips: ["walk"] }));
    project.write("run.glb", await createModel({ clips: ["run"] }));
    for (const args of [
      ["raw.glb", "./raw.glb"],
      ["raw.glb", "run.glb", "--run=run.glb"],
    ]) {
      const { status, output } = await project.run("prepare", ...args);
      expect(status).toBe(1);
      expect(output).toContain("would overwrite");
    }
    const turned = await project.run("turn", "raw.glb", "raw.glb", "--turn=9");
    expect(turned.output).toContain("would overwrite");
  });

  test("takes clips of the model itself if joints share a name", async ({
    project,
  }) => {
    const jointNames: [string, string] = ["Bone", "Bone"];
    const raw = await createModel({ clips: ["Walking", "walk"], jointNames });
    project.write("raw.glb", raw);
    const { status, output } = await project.run(
      "prepare",
      "raw.glb",
      "android.glb",
      "--walk=raw.glb#Walking",
      "--run=raw.glb#walk",
    );
    expect(status).toBe(0);
    expect(output).not.toContain("Left out");
    const before = await loadModel(project.path("raw.glb"));
    const after = await loadModel(project.path("android.glb"));
    expect(after.animations.map(({ name }) => name)).toEqual(["walk", "run"]);
    for (const [name, original] of [
      ["walk", "Walking"],
      ["run", "walk"],
    ] as const)
      expect(
        sizeOf(pose(after, name, 0.99)).distanceTo(
          sizeOf(pose(before, original, 0.99)),
        ),
      ).toBeLessThan(0.002);

    // In another file, it is not clear which joint is meant.
    project.write("run.glb", raw);
    const refused = await project.run(
      "prepare",
      "raw.glb",
      "other.glb",
      "--run=run.glb#walk",
    );
    expect(refused.status).toBe(1);
    expect(refused.output).toContain('several nodes named "Bone"');
  });

  test("leaves out a second clip of the same name", async ({ project }) => {
    project.write("raw.glb", await createModel({ clips: ["walk", "walk"] }));
    const { output } = await project.run("prepare", "raw.glb", "a.glb");
    expect(output).toContain('Left out the clip "walk"');
    const { animations } = await loadModel(project.path("a.glb"));
    expect(animations).toHaveLength(1);
  });

  test("leaves small textures at their size", async ({ project }) => {
    project.write("raw.glb", await createModel({ texture: 256 }));
    await project.run("prepare", "raw.glb", "crate.glb");
    const { textures } = await readModel(project.path("crate.glb"));
    expect(textures).toEqual([{ type: "image/webp", size: [256, 256] }]);
  });

  test("combines clips from several files", async ({ project }) => {
    const rig = { clips: ["Armature|Walking"] };
    project.write("walking.glb", await createModel(rig));
    project.write(
      "moves.glb",
      await createModel({ clips: ["Jump", "Running", "Rest"] }),
    );
    const { status, output } = await project.run(
      "prepare",
      "walking.glb",
      "assets/android/android.glb",
      "--walk=walking.glb",
      "--run=moves.glb#Running",
      "--idle=moves.glb#Rest",
    );
    expect(status).toBe(0);
    expect(output).not.toContain("Left out");

    const file = project.path("assets/android/android.glb");
    const model = await loadModel(file);
    expect(model.animations.map(({ name }) => name).toSorted()).toEqual([
      "idle",
      "run",
      "walk",
    ]);
    // Each clip bends the skeleton by its own angle.
    const raw = await loadModel(project.path("moves.glb"));
    for (const [name, original] of [
      ["walk", "Jump"],
      ["run", "Running"],
      ["idle", "Rest"],
    ] as const)
      expect(
        sizeOf(pose(model, name, 0.99)).distanceTo(
          sizeOf(pose(raw, original, 0.99)),
        ),
      ).toBeLessThan(0.002);
  });

  test("keeps skin and clips intact", async ({ project }) => {
    const raw = await createModel({
      cells: 50,
      offset: [0, 0, 0],
      clips: ["walk"],
      tangents: true,
    });
    project.write("raw.glb", raw);
    const { status } = await project.run(
      "prepare",
      "raw.glb",
      "android.glb",
      "--turn=-90",
      "--height=1",
      "--triangles=2000",
    );
    expect(status).toBe(0);

    const before = await loadModel(project.path("raw.glb"));
    const after = await loadModel(project.path("android.glb"));
    expect(after.vertices.length).toBeLessThan(before.vertices.length / 2);
    // Simplifying removes vertices, but each one left must move as before.
    const placed = before.vertices.map(place);
    const originals = after.vertices.map((vertex) => {
      const distances = placed.map((other) => other.distanceTo(vertex));
      return distances.indexOf(Math.min(...distances));
    });
    for (const time of [0, 0.3, 0.5, 0.8, 0.99]) {
      const expected = pose(before, "walk", time).map(place);
      const distances = pose(after, "walk", time).map((vertex, index) =>
        vertex.distanceTo(expected[originals[index] ?? -1] ?? new Vector3()),
      );
      expect(Math.max(...distances)).toBeLessThan(0.005);
    }
  });

  test("limits the joints per vertex to 4", async ({ project }) => {
    project.write(
      "raw.glb",
      await createModel({ rigged: true, offset: [0, 0, 0], jointSets: 2 }),
    );
    await project.run("prepare", "raw.glb", "assets/crate/crate.glb");
    project.write("assets/crate/asset.json", CRATE);
    await project.run("credits");
    expect(await project.run("check")).toMatchObject({ status: 0 });
  });

  test("names the clips that it leaves out", async ({ project }) => {
    project.write("raw.glb", await createModel({ clips: ["walk", "Jump"] }));
    const { status, output } = await project.run(
      "prepare",
      "raw.glb",
      "android.glb",
    );
    expect(status).toBe(0);
    expect(output).toContain('Left out the clip "Jump"');
    const { animations } = await loadModel(project.path("android.glb"));
    expect(animations.map(({ name }) => name)).toEqual(["walk"]);
  });

  test.for<[string, ModelOptions, string, string]>([
    [
      "joints with other names",
      { clips: ["Running"], jointNames: ["Hips", "Chest"] },
      "run.glb",
      '"Chest"',
    ],
    [
      "bones of another length",
      { clips: ["Running"], bone: 0.26 },
      "run.glb",
      '"Spine"',
    ],
    ["no clip", { rigged: true }, "run.glb", "no clips"],
    [
      "several clips, none of them chosen",
      { clips: ["Running", "Jump"] },
      "run.glb",
      "run.glb#Jump",
    ],
    ["no clip of this name", { clips: ["Running"] }, "run.glb#Jump", '"Jump"'],
  ])(
    "refuses a file for a clip with %s",
    async ([, options, run, message], { project }) => {
      project.write("raw.glb", await createModel({ rigged: true }));
      project.write("run.glb", await createModel(options));
      const { status, output } = await project.run(
        "prepare",
        "raw.glb",
        "android.glb",
        `--run=${run}`,
      );
      expect(status).toBe(1);
      expect(output).toContain("run.glb");
      expect(output).toContain(message);
      expect(output).not.toContain("    at ");
      expect(project.has("android.glb")).toBe(false);
    },
  );

  test.for([
    { tangents: true, kept: true },
    // The shader would make an invalid pixel of it, which the glow spreads.
    { tangents: "one without length", kept: false },
  ] as const)(
    "keeps tangents only if all are valid: $tangents",
    async ({ tangents, kept }, { project }) => {
      const raw = { tangents, normalMap: true, flat: true };
      project.write("raw.glb", await createModel(raw));
      expect(
        await project.run("prepare", "raw.glb", "crate.glb"),
      ).toMatchObject({ status: 0 });
      const { attributes } = await readModel(project.path("crate.glb"));
      expect(attributes).toContain("NORMAL");
      expect(attributes.includes("TANGENT")).toBe(kept);
    },
  );

  test("makes cyan and amber lights glow, but nothing else", async ({
    project,
  }) => {
    const stripes = [CYAN, RUST, AMBER, GREY, WHITE, YELLOW];
    project.write("raw.glb", await createModel({ texture: 384, stripes }));
    const { status, output } = await project.run(
      "prepare",
      "raw.glb",
      "crate.glb",
    );
    expect(status).toBe(0);
    expect(output).toMatch(/Glow map: \d+ cyan and \d+ amber pixels/);
    const glow = await readGlow(project.path("crate.glb"), 6);
    expect(listLit(glow)).toEqual([true, false, true, false, false, true]);
    // In their own colours: cyan has little red, amber little blue.
    const [cyan = [], , amber = []] = glow?.colours ?? [];
    expect(cyan[0]).toBeLessThan(130);
    expect(cyan[2]).toBeGreaterThan(200);
    expect(amber[0]).toBeGreaterThan(200);
    expect(amber[2]).toBeLessThan(110);
    // Bloom in the game only shows what is brighter than white.
    expect(glow?.factor).toEqual([1, 1, 1]);
    expect(glow?.strength).toBeGreaterThan(1);
  });

  test("gives a model without lights no glow map", async ({ project }) => {
    const stripes = [RUST, GREY, WHITE, DARK_AMBER];
    project.write("raw.glb", await createModel({ texture: 256, stripes }));
    const { output } = await project.run("prepare", "raw.glb", "crate.glb");
    expect(output).toContain("Glow map: none");
    const { textures, extensions } = await readModel(project.path("crate.glb"));
    expect(textures).toHaveLength(1);
    expect(extensions).not.toContain("KHR_materials_emissive_strength");
  });

  test("does not take single pixels for lights", async ({ project }) => {
    const pixel = `<rect x="20" y="20" width="1" height="1" fill="${AMBER}"/>`;
    const specks = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${GREY}"/>${pixel}</svg>`,
      ),
    )
      .png()
      .toBuffer();
    const options = { damage: () => specks, imageType: "image/png" };
    project.write("raw.glb", await createModel({ texture: 64, ...options }));
    const { output } = await project.run("prepare", "raw.glb", "crate.glb");
    expect(output).toContain("Glow map: none");
  });

  test("takes other thresholds for lights", async ({ project }) => {
    const stripes = [CYAN, RUST, AMBER, DARK_AMBER];
    project.write("raw.glb", await createModel({ texture: 256, stripes }));
    const cases: [string[], boolean[]][] = [
      [["--glow-brightness=50"], [true, false, true, true]],
      [["--glow-saturation=65"], [false, false, true, false]],
      [["--glow-amber=15-55"], [true, true, true, false]],
      [["--glow-cyan=190-200"], [false, false, true, false]],
    ];
    await Promise.all(
      cases.map(async ([options, lit], index) => {
        const file = `crate-${index}.glb`;
        const args = ["raw.glb", file, ...options];
        expect(await project.run("prepare", ...args)).toMatchObject({
          status: 0,
        });
        const glow = await readGlow(project.path(file), 4);
        expect(listLit(glow), options.join(" ")).toEqual(lit);
      }),
    );
  });

  test("takes a glow map painted by hand instead", async ({ project }) => {
    const stripes = [CYAN, RUST, GREY, AMBER];
    project.write("raw.glb", await createModel({ texture: 256, stripes }));
    // Larger than the game allows, and in another format than textures of models
    const painting = createStripes(1200, [
      "black",
      "#ff2010",
      "black",
      "black",
    ]);
    project.write("glow.tiff", await painting.tiff().toBuffer());
    const args = ["raw.glb", "crate.glb", "--glow-map=glow.tiff"];
    const { status, output } = await project.run("prepare", ...args);
    expect(status).toBe(0);
    expect(output).toContain("Glow map: glow.tiff");
    const glow = await readGlow(project.path("crate.glb"), 4);
    expect(listLit(glow)).toEqual([false, true, false, false]);
    expect(glow?.strength).toBeGreaterThan(1);
    const { textures } = await readModel(project.path("crate.glb"));
    expect(textures).toContainEqual({ type: "image/webp", size: [1024, 1024] });
  });

  test("refuses a glow map that it cannot use", async ({ project }) => {
    const raw = await createModel({ texture: 64 });
    project.write("raw.glb", raw);
    project.write("broken.png", "not an image");
    project.write(
      "glow.png",
      await createStripes(64, ["red"]).png().toBuffer(),
    );
    const twoMaterials = editDescription(raw, (model) => {
      model["materials"].push({ name: "Glass" });
      const [mesh] = model["meshes"];
      mesh.primitives.push({ ...mesh.primitives[0], material: 1 });
    });
    project.write("two.glb", twoMaterials);
    for (const [message, ...args] of [
      ["missing.png", "raw.glb", "--glow-map=missing.png"],
      ["broken.png", "raw.glb", "--glow-map=broken.png"],
      ["2 materials", "two.glb", "--glow-map=glow.png"],
      ["Usage", "raw.glb", "--glow-map=glow.png", "--glow-brightness=50"],
    ] as const) {
      const [input, ...options] = args;
      const { status, output } = await project.run(
        "prepare",
        input,
        "crate.glb",
        ...options,
      );
      expect(status).toBe(1);
      expect(output).toContain(message);
      expect(output).not.toContain("    at ");
      expect(project.has("crate.glb")).toBe(false);
    }
  });

  test("keeps the glow that a model came with", async ({ project }) => {
    const stripes = [CYAN, GREY];
    const raw = await createModel({ texture: 64, stripes });
    const glowing = editDescription(raw, (model) => {
      model["materials"][0].emissiveFactor = [0, 0.5, 0];
    });
    project.write("raw.glb", glowing);
    const { output } = await project.run("prepare", "raw.glb", "crate.glb");
    expect(output).toContain("Glow map: the model's own");
    const [material] = readDescription(project.path("crate.glb")).materials;
    expect(material.emissiveFactor).toEqual([0, 0.5, 0]);
    expect(material).not.toHaveProperty("emissiveTexture");
  });

  test("says so if thresholds cannot change a model's own glow", async ({
    project,
  }) => {
    const stripes = [CYAN, RUST];
    project.write("raw.glb", await createModel({ texture: 64, stripes }));
    await project.run("prepare", "raw.glb", "once.glb");
    const again = ["once.glb", "twice.glb", "--glow-amber=15-55"];
    const { status, output } = await project.run("prepare", ...again);
    expect(status).toBe(1);
    expect(output).toContain("already glows");
    expect(project.has("twice.glb")).toBe(false);
  });

  test("replaces a glow map that is all black", async ({ project }) => {
    const stripes = [CYAN, GREY];
    const raw = await createModel({ texture: 64, stripes, blackGlow: true });
    project.write("raw.glb", raw);
    await project.run("prepare", "raw.glb", "crate.glb");
    const glow = await readGlow(project.path("crate.glb"), 2);
    expect(listLit(glow)).toEqual([true, false]);
  });

  test("lays a transparent glow map on black", async ({ project }) => {
    project.write("raw.glb", await createModel({ texture: 64 }));
    const painting = createStripes(64, ["#ff000020", "#ff0000"]);
    project.write("glow.png", await painting.png().toBuffer());
    const args = ["raw.glb", "crate.glb", "--glow-map=glow.png"];
    await project.run("prepare", ...args);
    const glow = await readGlow(project.path("crate.glb"), 2);
    expect(listLit(glow)).toEqual([false, true]);
  });

  test("places the glow map like the colour texture", async ({ project }) => {
    const transform = { KHR_texture_transform: { offset: [0.5, 0] } };
    const raw = await createModel({ texture: 64, stripes: [CYAN, GREY] });
    const moved = editDescription(raw, (model) => {
      model["extensionsUsed"] = ["KHR_texture_transform"];
      model["materials"][0].pbrMetallicRoughness.baseColorTexture.extensions =
        transform;
    });
    project.write("raw.glb", moved);
    await project.run("prepare", "raw.glb", "crate.glb");
    const [material] = readDescription(project.path("crate.glb")).materials;
    const { baseColorTexture } = material.pbrMetallicRoughness;
    expect(baseColorTexture.extensions).toMatchObject(transform);
    expect(material.emissiveTexture.extensions).toEqual(
      baseColorTexture.extensions,
    );
  });

  test("explains how to call it", async ({ project }) => {
    project.write("raw.glb", await createModel());
    for (const args of [
      ["raw.glb"],
      ["raw.glb", "crate.gltf"],
      ["raw.glb", "crate.glb", "--height=0"],
      ["raw.glb", "crate.glb", "--triangles=many"],
      ["raw.glb", "crate.glb", "--jump=raw.glb"],
      ["raw.glb", "crate.glb", "--glow-brightness=101"],
      ["raw.glb", "crate.glb", "--glow-saturation=-1"],
      ["raw.glb", "crate.glb", "--glow-amber=40"],
      ["raw.glb", "crate.glb", "--glow-cyan=200-160"],
    ]) {
      const { status, output } = await project.run("prepare", ...args);
      expect(status).toBe(1);
      expect(output).toContain("Usage: npm run assets:prepare");
    }
  });
});
