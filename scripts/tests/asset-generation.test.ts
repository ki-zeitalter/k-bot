import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { describe, expect, vi } from "vitest";
import { asObject } from "../factory/json-files.ts";
import { test as projectTest, type Project } from "./asset-project.ts";
import { IMAGE_RESULT, KEY, startFal } from "./fal-stand-in.ts";

const MODEL_LIST = "scripts/assets/generators.json";
const IMAGES = "fal-ai/nano-banana-2";
const MESHY = "meshy/t2.5/image-to-3d";
const EFFECTS = "fal-ai/stable-audio-3/small/sfx/text-to-audio";

/** A project on the branch `crate`, with a key, a limit of 1 dollar and the real model list. */
const test = projectTest.extend<{ fal: Awaited<ReturnType<typeof startFal>> }>({
  fal: [
    async ({ project }, use) => {
      const fal = await startFal();
      project.env["FAL_QUEUE_URL"] = fal.origin;
      project.env["FAL_API_URL"] = `${fal.origin}/v1`;
      project.write(".config/fal/key", `${KEY}\n`);
      project.write(".config/fal/limits.json", { default: 1, branches: {} });
      project.write(MODEL_LIST, readFileSync(MODEL_LIST, "utf8"));
      execFileSync("git", ["init", "-q", "-b", "crate"], {
        cwd: project.folder,
      });
      await use(fal);
      fal.close();
    },
    { auto: true },
  ],
});

const image = (project: Project, prompt = "A crate", ...more: string[]) =>
  project.run(
    "generate",
    "supply-crate",
    `--model=${IMAGES}`,
    `--prompt=${prompt}`,
    ...more,
  );

const readJson = (project: Project, path: string) =>
  JSON.parse(readFileSync(project.path(path), "utf8")) as unknown;

describe("generating an asset", { concurrent: true }, () => {
  test("saves the result, prints price and total, and records the step", async ({
    project,
    fal,
  }) => {
    fal.estimate = 0.08;
    const { status, output } = await image(
      project,
      "A crate",
      "--setting=aspect_ratio=1:1",
      "--setting=seed=5",
    );
    expect(output).toContain("Price: $0.08");
    expect(output).toContain("Spent on the branch crate: $0.08");
    expect(output).not.toContain(KEY);
    expect(status).toBe(0);
    expect(fal.sent).toMatchObject([
      {
        model: IMAGES,
        input: { prompt: "A crate", aspect_ratio: "1:1", seed: 5 },
      },
    ]);
    const file = "assets-raw/supply-crate/1-nano-banana-2/images.0.png";
    expect(output).toContain(file);
    expect(readFileSync(project.path(file), "utf8")).toBe("3f482b8b.png");
    expect(readJson(project, "assets/supply-crate/asset.json")).toEqual({
      title: "Supply crate",
      kind: "image",
      origin: "generated",
      licence: "CC BY-NC-SA 4.0",
      steps: [
        {
          generator: "Nano Banana 2",
          model: IMAGES,
          date: new Date().toISOString().slice(0, 10),
          prompt: "A crate",
          settings: { aspect_ratio: "1:1", seed: 5 },
        },
      ],
    });
    expect(output).toContain('"author" is missing');
  });

  test("refuses models that are not in the model list", async ({
    project,
    fal,
  }) => {
    const { status, output } = await project.run(
      "generate",
      "supply-crate",
      "--model=fal-ai/veo-9",
      "--prompt=A crate",
    );
    expect(status).toBe(1);
    expect(output).toContain('"fal-ai/veo-9" is not in the model list');
    expect(output).toContain(IMAGES);
    expect(fal.sent).toEqual([]);
  });

  test.for<[string, string[], string]>([
    ["settings that raise the price", ["num_images=4"], "num_images"],
    ["more images than one", ["limit_generations=false"], "limit_generations"],
    ["links", ["image=https://example.com/a.png"], "--file"],
    ["links inside of lists", ['history=[{"a":"http://b.c/d"}]'], "--file"],
    ["embedded files", ["image=data:image/png;base64,AA"], "--file"],
  ])("refuses %s", async ([, settings, expected], { project, fal }) => {
    const { status, output } = await image(
      project,
      "A crate",
      ...settings.map((setting) => `--setting=${setting}`),
    );
    expect(status).toBe(1);
    expect(output).toContain(expected);
    expect(fal.sent).toEqual([]);
  });

  test.for<[string, string[]]>([
    ["on main", ["symbolic-ref", "HEAD", "refs/heads/main"]],
    ["without a branch", ["checkout", "-q", "--detach"]],
  ])("refuses to generate %s", async ([, command], { project, fal }) => {
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: project.folder });
    const author = ["-c", "user.name=a", "-c", "user.email=a@example.com"];
    git(...author, "commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "a");
    git(...command);
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("branch");
    expect(fal.sent).toEqual([]);
  });

  test("says how to store a key and a limit if there are none", async ({
    project,
    fal,
  }) => {
    for (const file of ["key", "limits.json"]) {
      rmSync(project.path(`.config/fal/${file}`));
      const { status, output } = await image(project);
      expect(status).toBe(1);
      expect(output).toContain("scripts/agent-container fal-login");
      project.write(".config/fal/key", KEY);
    }
    expect(fal.sent).toEqual([]);
  });
});

describe("the price of a request", { concurrent: true }, () => {
  test("is the maximum of the model list if fal.ai has no estimate", async ({
    project,
    fal,
  }) => {
    fal.estimate = "not_supported";
    const { output } = await image(project);
    expect(output).toContain("Price: at most $0.12");
    expect(output).toContain("Spent on the branch crate: $0.12");
  });

  test("is the maximum of the model list if the estimate fails", async ({
    project,
    fal,
  }) => {
    fal.estimateAnswer = { status: 500, body: {} };
    expect((await image(project)).output).toContain("Price: at most $0.12");
  });

  test("must be known", async ({ project, fal }) => {
    project.write(MODEL_LIST, {
      [IMAGES]: { name: "Images", kind: "image", promptField: "prompt" },
    });
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("price");
    expect(fal.sent).toEqual([]);
  });

  test("must not be over the maximum of the model list", async ({
    project,
    fal,
  }) => {
    fal.estimate = 0.13;
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("$0.13");
    expect(output).toContain("$0.12");
    expect(fal.sent).toEqual([]);
  });

  test("shows that a request is invalid before it costs anything", async ({
    project,
    fal,
  }) => {
    fal.estimate = "invalid_input";
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("seed: Not a number");
    expect(fal.sent).toEqual([]);
  });
});

describe("the limit of a branch", { concurrent: true }, () => {
  test("stops requests that would exceed it, across worktrees and sessions", async ({
    project,
    fal,
  }) => {
    fal.estimate = 0.1;
    project.write(".config/fal/limits.json", {
      default: 5,
      branches: { crate: 0.2 },
    });
    await image(project, "First");
    expect((await image(project, "Second")).status).toBe(0);
    const { status, output } = await image(project, "Third");
    expect(status).toBe(1);
    expect(output).toContain("Spent on the branch crate: $0.20");
    expect(output).toContain("scripts/agent-container fal-limit crate");
    expect(fal.sent).toHaveLength(2);
  });

  test("counts each branch on its own", async ({ project, fal }) => {
    fal.estimate = 0.1;
    project.write(".config/fal/limits.json", { default: 0.1, branches: {} });
    await image(project);
    execFileSync("git", ["symbolic-ref", "HEAD", "refs/heads/door"], {
      cwd: project.folder,
    });
    const { status, output } = await image(project);
    expect(output).toContain("Spent on the branch door: $0.10");
    expect(status).toBe(0);
  });

  test("holds for processes that run at the same time", async ({
    project,
    fal,
  }) => {
    fal.estimate = 0.1;
    project.write(".config/fal/limits.json", { default: 0.3, branches: {} });
    const runs = await Promise.all(
      Array.from({ length: 8 }, (_, index) => image(project, `No. ${index}`)),
    );
    expect(runs.filter(({ status }) => status === 0)).toHaveLength(3);
    expect(fal.sent).toHaveLength(3);
  });
});

const IMAGE_FILE = "assets-raw/supply-crate/1-nano-banana-2/images.0.png";

const model = (project: Project, ...more: string[]) =>
  project.run("generate", "supply-crate", `--model=${MESHY}`, ...more);

describe("generating from files", { concurrent: true }, () => {
  test("sends them inside the request and records all steps that led to the result", async ({
    project,
    fal,
  }) => {
    await image(project);
    fal.result.body = {
      model_glb: { url: "<file:model.glb>" },
      model_urls: { glb: { url: "<file:model.glb>" }, fbx: null },
      texture_urls: [{ normal: { url: "<file:normal.png>" } }],
    };
    const { status, output } = await model(
      project,
      `--file=image_url=${IMAGE_FILE}`,
      "--setting=target_polycount=5000",
    );
    expect(output).toContain("Price: at most $0.80");
    expect(status).toBe(0);
    expect(fal.sent[1]).toEqual({
      model: MESHY,
      input: {
        // "3f482b8b.png", the content of the file
        image_url: "data:image/png;base64,M2Y0ODJiOGIucG5n",
        target_polycount: 5000,
        enable_pbr: true,
      },
    });
    const folder = "assets-raw/supply-crate/2-image-to-3d";
    expect(project.has(`${folder}/model_glb.glb`)).toBe(true);
    expect(project.has(`${folder}/texture_urls.0.normal.png`)).toBe(true);
    expect(project.has(`${folder}/model_urls.glb.glb`)).toBe(false);
    const record = readFileSync(
      project.path("assets/supply-crate/asset.json"),
      "utf8",
    );
    expect(JSON.parse(record)).toMatchObject({
      kind: "model",
      creditLine: "Model created with Meshy – CC BY 4.0",
      steps: [
        { model: IMAGES, prompt: "A crate" },
        {
          model: MESHY,
          prompt: "",
          settings: { target_polycount: 5000, image_url: "images.0.png" },
        },
      ],
    });
    expect(record).not.toMatch(/https?:|0\.8|requests/);
  });

  test("records only the attempt that was used", async ({ project, fal }) => {
    fal.estimate = 0.1;
    await image(project, "First");
    await image(project, "Second");
    await model(
      project,
      "--file=image_url=assets-raw/supply-crate/2-nano-banana-2/images.0.png",
    );
    expect(readJson(project, "assets/supply-crate/asset.json")).toMatchObject({
      steps: [{ prompt: "Second" }, { model: MESHY }],
    });
  });

  test("sends a model inside the request", async ({ project, fal }) => {
    project.write("android.glb", "glTF");
    fal.result.body = { rigged_character_glb: { url: "<file:rigged.glb>" } };
    const { status } = await project.run(
      "generate",
      "android",
      "--model=meshy/rigging",
      "--file=model_url=android.glb",
    );
    expect(status).toBe(0);
    expect(fal.sent[0]?.input).toEqual({
      model_url: "data:model/gltf-binary;base64,Z2xURg==",
    });
  });

  test("sends several files for a setting that takes several", async ({
    project,
    fal,
  }) => {
    project.write("a.png", "a");
    project.write("b.jpg", "b");
    const { output } = await project.run(
      "generate",
      "supply-crate",
      `--model=${IMAGES}/edit`,
      "--prompt=Both",
      "--file=image_urls=a.png",
      "--file=image_urls=b.jpg",
    );
    expect(fal.sent[0]?.input["image_urls"]).toEqual([
      "data:image/png;base64,YQ==",
      "data:image/jpeg;base64,Yg==",
    ]);
    expect(output).toContain("a.png: unknown how it was made");
  });

  test.for<[string, string[], string]>([
    ["a setting that takes none", ["--file=image=a.png"], "image_url"],
    ["a missing file", ["--file=image_url=b.png"], "b.png"],
    ["an unknown type of file", ["--file=image_url=a.txt"], "a.txt"],
    [
      "a prompt for a model without one",
      ["--file=image_url=a.png", "--prompt=A crate"],
      "takes no prompt",
    ],
  ])("refuses %s", async ([, args, expected], { project, fal }) => {
    project.write("a.png", "a");
    project.write("a.txt", "a");
    const { status, output } = await model(project, ...args);
    expect(status).toBe(1);
    expect(output).toContain(expected);
    expect(fal.sent).toEqual([]);
  });
});

describe("the record of an asset", { concurrent: true }, () => {
  test("keeps what was entered by hand", async ({ project }) => {
    project.write("assets/supply-crate/asset.json", {
      title: "Crate of supplies",
      author: "octocat",
      licence: "CC BY 4.0",
    });
    const { output } = await image(project);
    expect(readJson(project, "assets/supply-crate/asset.json")).toMatchObject({
      title: "Crate of supplies",
      author: "octocat",
      licence: "CC BY 4.0",
    });
    expect(output).not.toContain("is missing");
  });

  test("does not pass on the licence of a third-party asset", async ({
    project,
  }) => {
    project.write("assets/supply-crate/asset.json", {
      title: "Crate",
      origin: "third-party",
      author: "octocat",
      licence: "CC BY 4.0",
      source: "https://example.com/crate",
    });
    await image(project);
    const record = readJson(project, "assets/supply-crate/asset.json");
    expect(record).toMatchObject({
      title: "Crate",
      licence: "CC BY-NC-SA 4.0",
    });
    expect(record).not.toHaveProperty("source");
  });

  test("must be readable before anything is paid", async ({ project, fal }) => {
    project.write("assets/supply-crate/asset.json", "{");
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("asset.json");
    expect(fal.sent).toEqual([]);
  });
});

describe("a failed request", { concurrent: true }, () => {
  test("is booked back after an error of fal.ai", async ({ project, fal }) => {
    fal.result = { status: 500, body: { detail: [{ msg: "Broken" }] } };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("Broken");
    expect(output).toContain("Spent on the branch crate: $0.00");
  });

  test("is booked back if fal.ai does not accept it", async ({
    project,
    fal,
  }) => {
    fal.submitAnswer = {
      status: 401,
      body: { detail: `Bad key ${KEY}` },
    };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("Bad key");
    expect(output).not.toContain(KEY);
    expect(output).toContain("Spent on the branch crate: $0.00");
  });

  test("stays booked if fal.ai may bill it", async ({ project, fal }) => {
    fal.result = {
      status: 422,
      body: { detail: [{ loc: ["body", "prompt"], msg: "Not allowed" }] },
    };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("prompt: Not allowed");
    expect(output).toContain("Spent on the branch crate: $0.12");
  });

  test("is booked back for a model whose failures are free", async ({
    project,
    fal,
  }) => {
    project.write("a.png", "a");
    fal.result = { status: 422, body: { detail: "No" } };
    const { output } = await model(project, "--file=image_url=a.png");
    expect(output).toContain("Spent on the branch crate: $0.00");
  });

  test("is one whose result has no files", async ({ project, fal }) => {
    fal.result.body = { images: [], description: "I cannot draw that" };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("no files");
    expect(output).toContain("Spent on the branch crate: $0.12");
    expect(project.has("assets/supply-crate/asset.json")).toBe(false);
  });

  test("stays booked if the answer does not say who failed", async ({
    project,
    fal,
  }) => {
    fal.result = { status: 502, body: {} };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("Run the same command again");
    expect(output).toContain("Spent on the branch crate: $0.12");
  });

  test("stays booked if fal.ai fails while it takes the request", async ({
    project,
    fal,
  }) => {
    fal.submitAnswer = { status: 500, body: { detail: "Broken" } };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("Spent on the branch crate: $0.12");
  });

  test("can be sent again", async ({ project, fal }) => {
    fal.result = { status: 500, body: { detail: "Broken" } };
    await image(project);
    fal.result = { status: 200, body: IMAGE_RESULT };
    expect((await image(project)).status).toBe(0);
    expect(fal.sent).toHaveLength(2);
  });
});

describe("an interrupted request", { concurrent: true }, () => {
  test("is resumed after the process was killed, even at the limit", async ({
    project,
    fal,
  }) => {
    project.write(".config/fal/limits.json", { default: 0.12, branches: {} });
    fal.isRunning = true;
    const { child, finished } = project.start(
      "generate",
      "supply-crate",
      `--model=${IMAGES}`,
      "--prompt=A crate",
    );
    await vi.waitUntil(() => fal.statusRequests > 0, { timeout: 20_000 });
    child.kill("SIGKILL");
    await finished;
    fal.isRunning = false;
    const { status, output } = await image(project);
    expect(output).toContain("Spent on the branch crate: $0.12");
    expect(status).toBe(0);
    expect(fal.sent).toHaveLength(1);
    expect(project.has(IMAGE_FILE)).toBe(true);
  });

  test("is resumed if a result could not be downloaded", async ({
    project,
    fal,
  }) => {
    fal.filesFail = true;
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("Run the same command again");
    fal.filesFail = false;
    expect((await image(project)).status).toBe(0);
    expect(fal.sent).toHaveLength(1);
  });

  test("is saved once if two processes resume it", async ({ project, fal }) => {
    fal.filesFail = true;
    await image(project);
    fal.filesFail = false;
    fal.isRunning = true;
    const asked = fal.statusRequests;
    const runs = [image(project), image(project)];
    await vi.waitUntil(() => fal.statusRequests >= asked + 4, {
      timeout: 20_000,
    });
    fal.isRunning = false;
    const results = await Promise.all(runs);
    expect(results.map(({ status }) => status)).toEqual([0, 0]);
    expect(
      results.filter(({ output }) => output.includes("Another process")),
    ).toHaveLength(1);
    expect(fal.sent).toHaveLength(1);
    expect(project.has("assets-raw/supply-crate/2-nano-banana-2")).toBe(false);
  });

  test("is not resumed for another prompt", async ({ project, fal }) => {
    fal.filesFail = true;
    await image(project);
    fal.filesFail = false;
    await image(project, "Another crate");
    expect(fal.sent).toHaveLength(2);
  });

  test("is not sent again if fal.ai may have it, unless told to", async ({
    project,
    fal,
  }) => {
    fal.submitAnswer = "cut off";
    expect((await image(project)).status).toBe(1);
    fal.submitAnswer = undefined;
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("--again");
    expect(fal.sent).toHaveLength(1);

    const again = await image(project, "A crate", "--again");
    expect(again.status).toBe(0);
    // Both may be billed.
    expect(again.output).toContain("Spent on the branch crate: $0.24");
  });

  test("is resumed with --again, too, if fal.ai has it", async ({
    project,
    fal,
  }) => {
    fal.filesFail = true;
    await image(project);
    fal.filesFail = false;
    const { status, output } = await image(project, "A crate", "--again");
    expect(status).toBe(0);
    expect(output).toContain("Spent on the branch crate: $0.12");
    expect(fal.sent).toHaveLength(1);
  });

  test("still needs --again after --again was refused at the limit", async ({
    project,
    fal,
  }) => {
    project.write(".config/fal/limits.json", { default: 0.12, branches: {} });
    fal.submitAnswer = "cut off";
    await image(project);
    fal.submitAnswer = undefined;
    const refused = await image(project, "A crate", "--again");
    expect(refused.output).toContain("exceed the limit");
    project.write(".config/fal/limits.json", { default: 1, branches: {} });
    expect((await image(project)).output).toContain("add --again");
    expect(fal.sent).toHaveLength(1);
  });

  test("is given up if fal.ai no longer has its result", async ({
    project,
    fal,
  }) => {
    fal.filesFail = true;
    await image(project);
    fal.result = { status: 404, body: {} };
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("no longer has");
    expect(output).toContain("Spent on the branch crate: $0.12");
  });
});

describe("the model list", { concurrent: true }, () => {
  test("holds every generator of the spec with a maximum price", () => {
    const list: unknown = JSON.parse(readFileSync(MODEL_LIST, "utf8"));
    const generators = Object.values(asObject(list)).map(asObject);
    expect(new Set(generators.map(({ name }) => name))).toEqual(
      new Set([
        "Meshy T2.5",
        "Meshy rigging",
        "Tripo H3.5",
        "Nano Banana 2",
        "Patina",
        "Stable Audio 3",
        "Chatterbox",
      ]),
    );
    for (const { maxPrice } of generators) expect(maxPrice).toBeGreaterThan(0);
  });

  test("asks for sounds as WAV, which preparation reads", async ({
    project,
    fal,
  }) => {
    fal.result.body = { audio: { url: "<file:a.wav>" }, seed: 1 };
    const { status } = await project.run(
      "generate",
      "door",
      `--model=${EFFECTS}`,
      "--prompt=A door",
    );
    expect(status).toBe(0);
    expect(fal.sent[0]?.input).toMatchObject({ output_format: "wav" });
    expect(project.has("assets-raw/door/1-text-to-audio/audio.wav")).toBe(true);
  });
});
