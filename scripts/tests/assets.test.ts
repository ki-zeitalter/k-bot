import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test as baseTest } from "vitest";

/** A complete `asset.json` for each origin. */
const GENERATED = {
  title: "Supply crate",
  kind: "model",
  origin: "generated",
  author: "octocat",
  licence: "CC BY-NC-SA 4.0",
  creditLine: "Model created with Meshy – CC BY 4.0",
  steps: [
    {
      generator: "Meshy T2.5",
      model: "fal-ai/meshy/example",
      date: "2026-12-29",
      prompt: "A crate",
      settings: { polycount: 5000 },
    },
  ],
};
const HANDMADE = {
  title: "Station hum",
  kind: "sound",
  origin: "handmade",
  author: "octocat",
  licence: "CC BY-NC-SA 4.0",
};
const THIRD_PARTY = {
  title: "Metal door",
  kind: "sound",
  origin: "third-party",
  author: "octocat",
  licence: "CC BY 4.0",
  creditLine: "Metal door by Jo Doe",
  source: "https://example.com/door",
};

/** A project folder of its own for each test, in which the commands run as real processes. */
function createProject() {
  const folder = mkdtempSync(join(tmpdir(), "assets-test-"));

  /** Writes a file: an object as JSON, a number as an empty file of that many bytes. */
  function write(path: string, content: string | number | object) {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    if (typeof content === "number") {
      writeFileSync(file, "");
      truncateSync(file, content);
    } else {
      writeFileSync(
        file,
        typeof content === "string" ? content : JSON.stringify(content),
      );
    }
  }

  async function run(command: "check" | "credits") {
    const script = fileURLToPath(
      new URL(`../assets/${command}.ts`, import.meta.url),
    );
    const child = spawn(process.execPath, [script], { cwd: folder });
    let output = "";
    child.stdout.on("data", (data) => (output += String(data)));
    child.stderr.on("data", (data) => (output += String(data)));
    await once(child, "close");
    return { status: child.exitCode, output };
  }

  return {
    folder,
    write,
    run,
    addAsset(name: string, data: object, size = 10) {
      write(`assets/${name}/asset.json`, data);
      write(`assets/${name}/${name}.bin`, size);
    },
    readCredits: () => readFileSync(join(folder, "CREDITS.md"), "utf8"),
    hasCredits: () => existsSync(join(folder, "CREDITS.md")),
  };
}

const test = baseTest.extend<{ project: ReturnType<typeof createProject> }>({
  project: async ({ onTestFinished }, use) => {
    const project = createProject();
    onTestFinished(() => {
      rmSync(project.folder, { recursive: true, force: true });
    });
    await use(project);
  },
});

describe("the check of asset.json", { concurrent: true }, () => {
  test("passes with no assets at all", async ({ project }) => {
    expect(await project.run("check")).toMatchObject({ status: 0 });
  });

  test("fails if asset.json is missing", async ({ project }) => {
    project.write("assets/crate/crate.glb", 10);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/crate: asset.json is missing");
  });

  test.for<[string, object, string]>([
    ["title", GENERATED, "title"],
    ["kind", GENERATED, "kind"],
    ["origin", GENERATED, "origin"],
    ["author", GENERATED, "author"],
    ["licence", GENERATED, "licence"],
    ["steps of a generated asset", GENERATED, "steps"],
    ["credit line that Meshy needs", GENERATED, "creditLine"],
    ["source of a third-party asset", THIRD_PARTY, "source"],
    ["credit line that CC BY needs", THIRD_PARTY, "creditLine"],
  ])("fails without the %s", async ([, complete, field], { project }) => {
    project.addAsset("thing", { ...complete, [field]: undefined });
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain(`assets/thing: "${field}" is missing`);
  });

  test.for(["generator", "model", "date", "prompt", "settings"])(
    "fails if a step lacks its %s",
    async (field, { project }) => {
      const [step] = GENERATED.steps;
      const steps = [step, { ...step, [field]: undefined }];
      project.addAsset("thing", { ...GENERATED, steps });
      const { status, output } = await project.run("check");
      expect(status).toBe(1);
      expect(output).toContain(`assets/thing: step 2: "${field}" is missing`);
    },
  );

  test.for<[string, object | string, string]>([
    ["is not JSON", "{", "not valid JSON"],
    ["is not an object", "[]", "not a JSON object"],
    ["has an unknown kind", { ...HANDMADE, kind: "smell" }, '"kind"'],
    ["has an empty title", { ...HANDMADE, title: " " }, '"title"'],
    [
      "has steps although it is handmade",
      { ...HANDMADE, steps: GENERATED.steps },
      '"steps"',
    ],
    [
      "credits Meshy in other words",
      { ...GENERATED, creditLine: "Thanks" },
      '"creditLine" must contain "Model created with Meshy – CC BY 4.0"',
    ],
    [
      "has a link to fal.ai in the settings",
      {
        ...GENERATED,
        steps: [
          {
            ...GENERATED.steps[0],
            settings: { image: "https://v3.fal.media/files/a.png" },
          },
        ],
      },
      "fal.ai links",
    ],
    ["names a price", { ...HANDMADE, cost: 1 }, '"cost"'],
    [
      "has a source that is not a link",
      { ...THIRD_PARTY, source: "a friend" },
      '"source"',
    ],
  ])("fails if it %s", async ([, data, message], { project }) => {
    project.addAsset("thing", HANDMADE);
    project.write("assets/thing/asset.json", data);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/thing: ");
    expect(output).toContain(message);
  });

  test("lists the problems of all assets at once", async ({ project }) => {
    project.addAsset("one", { ...HANDMADE, title: undefined });
    project.addAsset("two", { ...HANDMADE, author: undefined });
    const { output } = await project.run("check");
    expect(output).toContain('assets/one: "title"');
    expect(output).toContain('assets/two: "author"');
  });
});

const MB = 1024 ** 2;
/** The start of a WebP file. */
const WEBP = "RIFF\0\0\0\0WEBP";
const EXCEPTIONS = "assets/exceptions.json";

describe("the check of files and licences", { concurrent: true }, () => {
  test.for<[string, object, number, string]>([
    ["1 MB", HANDMADE, MB, "more than 1 MB"],
    [
      "2 MB for music",
      { ...HANDMADE, kind: "music" },
      2 * MB,
      "more than 2 MB",
    ],
  ])("fails for a file over %s", async (row, { project }) => {
    const [, data, size, message] = row;
    project.addAsset("thing", data, size);
    expect(await project.run("credits")).toMatchObject({ status: 0 });
    expect(await project.run("check")).toMatchObject({ status: 0 });

    project.addAsset("thing", data, size + 1);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/thing/thing.bin");
    expect(output).toContain(message);
  });

  test("fails for a large reference image", async ({ project }) => {
    project.addAsset("thing", { ...HANDMADE, kind: "music" });
    project.write("assets/thing/reference.webp", WEBP.padEnd(MB + 1));
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/thing/reference.webp");
  });

  test("fails if the prepared file is missing", async ({ project }) => {
    project.write("assets/thing/asset.json", HANDMADE);
    project.write("assets/thing/reference.webp", WEBP);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/thing: the prepared file is missing");
  });

  test("fails for a reference image that is not WebP", async ({ project }) => {
    project.addAsset("thing", HANDMADE);
    project.write("assets/thing/reference.webp", WEBP);
    await project.run("credits");
    expect(await project.run("check")).toMatchObject({ status: 0 });

    project.write("assets/thing/reference.webp", "\u0089PNG, renamed");
    const renamed = await project.run("check");
    expect(renamed.status).toBe(1);
    expect(renamed.output).toContain("assets/thing/reference.webp");

    project.write("assets/thing/reference.png", 10);
    const { output } = await project.run("check");
    expect(output).toContain("assets/thing/reference.png");
  });

  test("fails for a file outside an asset's folder", async ({ project }) => {
    project.write("assets/LICENSE", "Text");
    expect(await project.run("check")).toMatchObject({ status: 0 });
    project.write("assets/crate.glb", 10);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).toContain("assets/crate.glb");
  });

  test("warns when all assets together pass 200 MB", async ({ project }) => {
    project.write(EXCEPTIONS, [
      { asset: "thing", limit: "file size", reason: "A test" },
    ]);
    project.addAsset("thing", HANDMADE, 200 * MB);
    await project.run("credits");
    expect((await project.run("check")).output).not.toContain("200 MB");

    project.addAsset("other", HANDMADE, 1);
    await project.run("credits");
    const { status, output } = await project.run("check");
    expect(status).toBe(0);
    expect(output).toMatch(/warning.*200 MB/i);
  });

  test.for(["CC0", "CC0 1.0", "CC BY 4.0", "CC BY-NC-SA 4.0"])(
    "accepts a third-party asset under %s",
    async (licence, { project }) => {
      project.addAsset("door", { ...THIRD_PARTY, licence });
      await project.run("credits");
      expect(await project.run("check")).toMatchObject({ status: 0 });
    },
  );

  test.for(["CC BY-SA 4.0", "CC BY-ND 4.0", "CC BY-NC 4.0", "All rights"])(
    "fails for a third-party asset under %s",
    async (licence, { project }) => {
      project.addAsset("door", { ...THIRD_PARTY, licence });
      const { status, output } = await project.run("check");
      expect(status).toBe(1);
      expect(output).toContain(`assets/door: the licence "${licence}"`);
    },
  );

  test("an exception covers only its asset and its limit", async ({
    project,
  }) => {
    const data = { ...THIRD_PARTY, licence: "All rights" };
    project.addAsset("door", data, MB + 1);
    project.addAsset("gate", data);
    await project.run("credits");
    const exception = { asset: "door", limit: "licence", reason: "Asked Jo" };
    project.write(EXCEPTIONS, [exception]);
    const { status, output } = await project.run("check");
    expect(status).toBe(1);
    expect(output).not.toContain("assets/door: the licence");
    expect(output).toContain("assets/gate: the licence");
    expect(output).toContain("assets/door/door.bin");

    project.write(EXCEPTIONS, [
      exception,
      { ...exception, limit: "file size" },
      { ...exception, asset: "gate" },
    ]);
    expect(await project.run("check")).toMatchObject({ status: 0 });
  });

  test.for<[string, unknown[]]>([
    ["reason", [{ asset: "door", limit: "licence" }]],
    ["asset", [{ limit: "licence", reason: "Asked Jo" }]],
    ["limit", [{ asset: "door", limit: "all", reason: "Asked Jo" }]],
  ])(
    "fails for an exception without a valid %s",
    async ([field, exceptions], { project }) => {
      project.write(EXCEPTIONS, exceptions);
      const { status, output } = await project.run("check");
      expect(status).toBe(1);
      expect(output).toContain(EXCEPTIONS);
      expect(output).toContain(`"${field}"`);
    },
  );
});

describe("the credits file", { concurrent: true }, () => {
  test("names who and what made each asset", async ({ project }) => {
    project.addAsset("hum", HANDMADE);
    project.addAsset("crate", { ...GENERATED, changes: "Repainted by hubot" });
    project.addAsset("door", THIRD_PARTY);
    expect(await project.run("credits")).toMatchObject({ status: 0 });

    const credits = project.readCredits();
    const headings = credits.match(/^## .*/gm);
    expect(headings).toEqual([
      "## Supply crate",
      "## Metal door",
      "## Station hum",
    ]);
    for (const text of [
      "octocat",
      "Meshy T2.5",
      "Model created with Meshy – CC BY 4.0",
      "CC BY-NC-SA 4.0",
      "Repainted by hubot",
      "Metal door by Jo Doe",
      "https://example.com/door",
      "AI-generated",
      "unofficial",
    ])
      expect(credits).toContain(text);
    // Prompts are for making a similar asset, not for readers.
    expect(credits).not.toContain("A crate");
  });

  test("does not name who added a third-party asset as its author", async ({
    project,
  }) => {
    project.addAsset("door", { ...THIRD_PARTY, licence: "CC0" });
    await project.run("credits");
    expect(project.readCredits()).toContain("Added by: octocat");
    expect(project.readCredits()).not.toContain("Author");
  });

  test("shows texts as they are, not as Markdown", async ({ project }) => {
    const title = "<b>Crate</b>\n# [x](y) *z*";
    project.addAsset("crate", { ...HANDMADE, title });
    await project.run("credits");
    expect(project.readCredits()).toContain(
      String.raw`## \<b\>Crate\</b\> # \[x\](y) \*z\*`,
    );
  });

  test("is not written if an asset.json has problems", async ({ project }) => {
    project.addAsset("crate", { ...HANDMADE, author: undefined });
    const { status, output } = await project.run("credits");
    expect(status).toBe(1);
    expect(output).toContain('assets/crate: "author" is missing');
    expect(project.hasCredits()).toBe(false);
  });

  test("fails the check if it is missing or out of date", async ({
    project,
  }) => {
    project.addAsset("crate", HANDMADE);
    const missing = await project.run("check");
    expect(missing.status).toBe(1);
    expect(missing.output).toContain("npm run assets:credits");

    await project.run("credits");
    expect(await project.run("check")).toMatchObject({ status: 0 });

    project.addAsset("crate", { ...HANDMADE, author: "hubot" });
    const outdated = await project.run("check");
    expect(outdated.status).toBe(1);
    expect(outdated.output).toContain("CREDITS.md is out of date");
  });

  test("is up to date in a checkout with Windows line ends", async ({
    project,
  }) => {
    project.addAsset("crate", HANDMADE);
    await project.run("credits");
    project.write("CREDITS.md", project.readCredits().replaceAll("\n", "\r\n"));
    expect(await project.run("check")).toMatchObject({ status: 0 });
  });

  test("still names a removed asset until it is built again", async ({
    project,
  }) => {
    project.addAsset("crate", HANDMADE);
    await project.run("credits");
    rmSync(join(project.folder, "assets"), { recursive: true });
    expect(await project.run("check")).toMatchObject({ status: 1 });
    await project.run("credits");
    expect(await project.run("check")).toMatchObject({ status: 0 });
  });
});
