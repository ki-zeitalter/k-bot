import { readFileSync } from "node:fs";
import { describe, expect } from "vitest";
import { test, type Project } from "../../tests/asset-project.ts";
import { asObject } from "../json-files.ts";
import { KEY } from "../../tests/fal-stand-in.ts";
import { startAssetRelay, startFalForTest } from "./support/asset-relay.ts";

const MODEL_LIST = "scripts/assets/generators.json";
const IMAGES = "fal-ai/nano-banana-2";
const IMAGE_FILE = "assets-raw/supply-crate/1-nano-banana-2/images.0.png";

/** The project of an agent: without a key, a limit or a Git branch. */
function useRelay(project: Project, url: string) {
  project.env["ASSET_RELAY_URL"] = url;
  project.write(MODEL_LIST, readFileSync(MODEL_LIST, "utf8"));
}

const image = (project: Project, ...more: string[]) =>
  project.run(
    "generate",
    "supply-crate",
    `--model=${IMAGES}`,
    "--prompt=A crate",
    ...more,
  );

const PROMPT = { prompt: "A crate" };
const MESHY = "meshy/t2.5/image-to-3d";
const RIGGING = "meshy/rigging";
const EFFECTS = "fal-ai/stable-audio-3/small/sfx/text-to-audio";
const SPEECH = "fal-ai/chatterbox/text-to-speech";

const embed = (type: string, content: Buffer | string) =>
  `data:${type};base64,${Buffer.from(content).toString("base64")}`;
const PNG = embed("image/png", Buffer.from("89504e470d0a1a0a00", "hex"));

/** A GLB file with only the part that describes the model. */
function glb(description: object | string) {
  const json = Buffer.from(
    typeof description === "string" ? description : JSON.stringify(description),
  );
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + json.length, 8);
  header.writeUInt32LE(json.length, 12);
  header.write("JSON", 16);
  return Buffer.concat([header, json]);
}
const model = (description: object | string) => ({
  model_url: embed("model/gltf-binary", glb(description)),
});

describe("the relay passes on", () => {
  test.for<[string, string, object]>([
    ["a prompt", IMAGES, PROMPT],
    ["an allowed setting", IMAGES, { ...PROMPT, resolution: "2K" }],
    ["a file", MESHY, { image_url: PNG, enable_pbr: true }],
    ["several files", `${IMAGES}/edit`, { ...PROMPT, image_urls: [PNG, PNG] }],
    [
      "a model that names its generator's website",
      RIGGING,
      model({ asset: { generator: "https://example.com" } }),
    ],
  ])("%s", async ([, path, input]) => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin);

    const response = await relay.send(`/${path}`, input);

    expect(await response.text()).toContain("status_url");
    expect(response.status).toBe(200);
    expect(fal.sent).toEqual([{ model: path, input }]);
  });
});

describe("the relay refuses", () => {
  test.for<[string, string, unknown]>([
    ["a model that is not listed", "/fal-ai/veo-9", PROMPT],
    ["a name that every object has", "/constructor", PROMPT],
    [
      "an address for fal.ai's answer",
      `/${IMAGES}?fal_webhook=https://example.com`,
      PROMPT,
    ],
    ["a path that leads elsewhere", `/${IMAGES}/../../other`, PROMPT],
    ["a body that is no object", `/${IMAGES}`, [PROMPT]],
    ["a body that is not JSON", `/${IMAGES}`, "A crate"],
    ["a missing prompt", `/${IMAGES}`, {}],
    ["a prompt that is no text", `/${IMAGES}`, { prompt: ["A crate"] }],
    [
      "a setting that raises the price",
      `/${IMAGES}`,
      { ...PROMPT, num_images: 4 },
    ],
  ])("%s", async ([, path, body]) => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin);

    const response = await relay.send(path, body);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await response.json()).toMatchObject({ detail: expect.any(String) });
    expect(fal.sent).toEqual([]);
    expect(relay.state()).toBe("working");
  });

  test.for<[string, string, object]>([
    ["a setting", IMAGES, { ...PROMPT, image: "https://example.com/a" }],
    ["a list", IMAGES, { ...PROMPT, history: [{ a: "s3://b/c" }] }],
    ["the name of a setting", IMAGES, { ...PROMPT, a: { "http://b.c": 1 } }],
    ["a prompt", IMAGES, { prompt: "Draw https://example.com/a" }],
    ["an unusual spelling", IMAGES, { prompt: "HTTPS:example.com/a" }],
    ["another unusual spelling", IMAGES, { prompt: "ftp:\\\\a.b\\c" }],
    ["one slash", IMAGES, { ...PROMPT, image: "ftp:/example.com/a" }],
    ["a file of the server", IMAGES, { ...PROMPT, image: "file:/etc/passwd" }],
    ["no protocol", IMAGES, { ...PROMPT, image: "www.example.com/a.png" }],
    ["a broken line", IMAGES, { prompt: "ht\ntp:\n//a.b/c" }],
    ["place of a file", MESHY, { image_url: "https://example.com/a.png" }],
    [
      "one of several files",
      `${IMAGES}/edit`,
      {
        ...PROMPT,
        image_urls: [PNG, "//example.com/a.png"],
      },
    ],
    ["an embedded file elsewhere", IMAGES, { ...PROMPT, image: PNG }],
    [
      "an embedded file of another type",
      MESHY,
      {
        image_url: embed("image/svg+xml", "<svg/>"),
      },
    ],
    [
      "a file that is not what it says",
      MESHY,
      {
        image_url: embed("image/png", '<svg href="https://example.com"/>'),
      },
    ],
    [
      "an embedded file that goes on",
      MESHY,
      {
        image_url: `${PNG}, https://example.com`,
      },
    ],
    [
      "a texture of a model",
      RIGGING,
      model({
        images: [{ uri: "https://example.com/a.png" }],
      }),
    ],
    [
      "a texture that a second list hides",
      RIGGING,
      model(
        '{"images":[{"\\u0075ri":"https://example.com/a.png"}],"images":[]}',
      ),
    ],
    [
      "an embedded file inside a model",
      RIGGING,
      model({ images: [{ uri: "data:image/svg+xml,<svg/>" }] }),
    ],
    ["a file beside a model", RIGGING, model({ buffers: [{ uri: "a.bin" }] })],
    [
      "a model that is cut off",
      RIGGING,
      {
        model_url: embed("model/gltf-binary", "glTF"),
      },
    ],
  ])("addresses and what could hide one: %s", async ([, path, input]) => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin);

    const response = await relay.send(`/${path}`, input);

    expect(response.status).toBe(400);
    expect(fal.sent).toEqual([]);
  });

  test("models that only the agent's own list has", async ({ project }) => {
    const fal = await startFalForTest();
    project.write(MODEL_LIST, {
      "fal-ai/veo-9": { name: "Veo", kind: "image", maxPrice: 0.01 },
    });
    const relay = await startAssetRelay(fal.origin, { cwd: project.folder });
    useRelay(project, relay.url);
    project.write(MODEL_LIST, {
      "fal-ai/veo-9": { name: "Veo", kind: "image", maxPrice: 0.01 },
    });

    const { status, output } = await project.run(
      "generate",
      "supply-crate",
      "--model=fal-ai/veo-9",
    );

    expect(status).toBe(1);
    expect(output).toContain("model list of main");
    expect(fal.sent).toEqual([]);
  });

  test("requests that would cost more than the list's maximum", async () => {
    const fal = await startFalForTest();
    fal.estimate = 0.126;
    const relay = await startAssetRelay(fal.origin);

    const response = await relay.send(`/${SPEECH}`, { text: "Hello" });

    expect(response.status).toBe(403);
    expect(await response.text()).not.toMatch(/\d/);
    expect(fal.sent).toEqual([]);
  });

  test("texts to speak that are too long for the maximum price, even without an estimate", async () => {
    const fal = await startFalForTest();
    fal.estimateAnswer = { status: 429, body: {} };
    const relay = await startAssetRelay(fal.origin);
    const speak = (length: number) =>
      relay.send(`/${SPEECH}`, { text: "a".repeat(length) });

    expect((await speak(5001)).status).toBe(400);
    expect((await speak(5000)).status).toBe(200);
    expect(fal.sent).toHaveLength(1);
  });

  test("what fal.ai would find invalid, and says why", async () => {
    const fal = await startFalForTest();
    fal.estimate = "invalid_input";
    const relay = await startAssetRelay(fal.origin);

    const response = await relay.send(`/${IMAGES}`, PROMPT);

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("seed: Not a number");
    expect(fal.sent).toEqual([]);
  });
});

type Fal = Awaited<ReturnType<typeof startFalForTest>>;
type Relay = Awaited<ReturnType<typeof startAssetRelay>>;

const nextPrompt = (() => {
  let count = 0;
  return () => ({ prompt: `Crate ${(count += 1)}` });
})();

/** Sends an image request, 0.12 at most, and waits until the relay knows how it ended. */
async function generate(relay: Relay): Promise<number> {
  const response = await relay.send(`/${IMAGES}`, nextPrompt());
  const body = asObject(await response.json());
  const path = String(body["status_url"]).slice(relay.url.length);
  if (response.ok)
    await expect
      .poll(async () => (await relay.send(path)).json())
      .toMatchObject({ status: "COMPLETED" });
  return response.status;
}

describe("the asset limit of a run", () => {
  test("counts the maximum price of the list, and is reported once it stops a request", async () => {
    const fal = await startFalForTest();
    fal.estimate = 0.01;
    const relay = await startAssetRelay(fal.origin, { limit: "0.24" });

    expect(await generate(relay)).toBe(200);
    expect(await generate(relay)).toBe(200);
    // The agent may have finished its work with this request.
    expect(relay.state()).toBe("working");

    const refused = await relay.send(`/${IMAGES}`, PROMPT);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      detail:
        "The asset limit of this run is reached. The relay sends no further requests.",
    });
    expect(relay.state()).toBe("limit reached");
    expect(fal.sent).toHaveLength(2);
  });

  test("stops cheaper requests, too, but results can still be fetched", async () => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin, { limit: "0.2" });
    const response = await relay.send(`/${IMAGES}`, PROMPT);
    const { response_url: url } = asObject(await response.json());
    await relay.send(`/${IMAGES}`, PROMPT);

    const cheaper = await relay.send(`/${EFFECTS}`, PROMPT);

    expect(cheaper.status).toBe(403);
    await expect.poll(async () => (await fetch(String(url))).status).toBe(200);
  });

  test("holds for requests at the same time", async () => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin, { limit: "0.4" });

    const statuses = await Promise.all(
      Array.from({ length: 10 }, () => generate(relay)),
    );

    expect(statuses.filter((status) => status === 200)).toHaveLength(3);
    expect(fal.sent).toHaveLength(3);
  });

  test.for<[string, (fal: Fal) => void]>([
    [
      "fal.ai does not accept",
      (fal) => (fal.submitAnswer = { status: 401, body: { detail: "No" } }),
    ],
    [
      "end with an error of fal.ai",
      (fal) => (fal.result = { status: 500, body: { detail: "Broken" } }),
    ],
  ])("does not count requests that %s", async ([, fail]) => {
    const fal = await startFalForTest();
    const { result } = fal;
    fail(fal);
    const relay = await startAssetRelay(fal.origin, { limit: "0.12" });

    await generate(relay);
    await generate(relay);
    fal.submitAnswer = undefined;
    fal.result = result;

    expect(await generate(relay)).toBe(200);
    expect(await generate(relay)).toBe(403);
  });

  test.for<[string, (fal: Fal) => void]>([
    ["break off while they are sent", (fal) => (fal.submitAnswer = "cut off")],
    [
      "fal.ai answers with an error of its own",
      (fal) => (fal.submitAnswer = { status: 500, body: {} }),
    ],
    [
      "the model refuses",
      (fal) => (fal.result = { status: 422, body: { detail: "No" } }),
    ],
    ["have lost their result", (fal) => (fal.result.status = 404)],
  ])("counts requests that %s", async ([, fail]) => {
    const fal = await startFalForTest();
    fail(fal);
    const relay = await startAssetRelay(fal.origin, { limit: "0.23" });

    await generate(relay);

    expect(await generate(relay)).toBe(403);
    expect(relay.state()).toBe("limit reached");
  });

  test.for(["", "0", "-1.01", "Infinity", "a lot"])(
    "must be valid: '%s'",
    async (limit) => {
      await expect(
        startAssetRelay("http://127.0.0.1:1", { limit }),
      ).rejects.toThrow("FACTORY_ASSET_LIMIT_USD");
    },
  );
});

test("the relay's log has no key, prompts, amounts or texts of fal.ai", async () => {
  const fal = await startFalForTest();
  fal.estimate = 0.07;
  const relay = await startAssetRelay(fal.origin, { limit: "0.37" });

  expect(await generate(relay)).toBe(200);
  fal.result = { status: 422, body: { detail: `Bad ${KEY} Hello` } };
  await generate(relay);
  await relay.send("/::error::Hello", PROMPT);
  await relay.send(`/${IMAGES}`, { ...PROMPT, "::Hello": "http://a.b" });
  await generate(relay);
  await generate(relay);

  await expect.poll(relay.output).toContain("limit");
  const output = relay.output();
  expect(output).toContain(`${IMAGES}: done`);
  expect(output).toContain(`${IMAGES}: failed`);
  for (const secret of [KEY, "Hello", "Crate", "::", "$"])
    expect(output).not.toContain(secret);
  expect(output.replaceAll("127.0.0.1", "")).not.toMatch(/\d\.\d/);
});

test("the relay does not start with a blank key", async () => {
  await expect(
    startAssetRelay("http://127.0.0.1:1", { key: " " }),
  ).rejects.toThrow("FACTORY_FAL_KEY");
});

test("the relay hides the key in the errors that it passes on", async () => {
  const fal = await startFalForTest();
  fal.submitAnswer = { status: 401, body: { detail: `Bad key ${KEY}` } };
  const relay = await startAssetRelay(fal.origin);

  const refused = await relay.send(`/${IMAGES}`, PROMPT);

  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({
    detail: expect.stringContaining("Bad key <key>"),
  });
});

describe("the script with the relay", () => {
  test("needs no key, limit or branch, and shows no amounts", async ({
    project,
  }) => {
    const fal = await startFalForTest();
    fal.estimate = 0.08;
    const relay = await startAssetRelay(fal.origin);
    useRelay(project, relay.url);

    const { status, output } = await image(project, "--setting=seed=5");

    expect(output).toContain(`Saved ${IMAGE_FILE}`);
    expect(status).toBe(0);
    expect(output).not.toMatch(/\$|price|spent|limit|0\.\d/i);
    expect(output).not.toContain(KEY);
    // The stand-in accepts only the real key.
    expect(fal.sent).toEqual([
      { model: IMAGES, input: { prompt: "A crate", seed: 5 } },
    ]);
    expect(readFileSync(project.path(IMAGE_FILE), "utf8")).toBe("3f482b8b.png");
    expect(
      JSON.parse(
        readFileSync(project.path("assets/supply-crate/asset.json"), "utf8"),
      ),
    ).toMatchObject({ steps: [{ model: IMAGES, prompt: "A crate" }] });
  });

  test("says that the limit is reached, without amounts", async ({
    project,
  }) => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin, { limit: "0.11" });
    useRelay(project, relay.url);

    const { status, output } = await image(project);

    expect(status).toBe(1);
    expect(output).toContain("asset limit of this run is reached");
    expect(output).not.toMatch(/\d/);
    expect(fal.sent).toEqual([]);
  });

  test("shows why a request failed, and can send it again", async ({
    project,
  }) => {
    const fal = await startFalForTest();
    const { result } = fal;
    fal.result = {
      status: 422,
      body: { detail: [{ loc: ["body", "prompt"], msg: "Not allowed" }] },
    };
    const relay = await startAssetRelay(fal.origin);
    useRelay(project, relay.url);

    const failed = await image(project);
    expect(failed.status).toBe(1);
    expect(failed.output).toContain("prompt: Not allowed");

    fal.result = result;
    expect((await image(project)).status).toBe(0);
    expect(fal.sent).toHaveLength(2);
  });

  test("resumes a request whose result the relay could not download", async ({
    project,
  }) => {
    const fal = await startFalForTest();
    fal.filesFail = true;
    const relay = await startAssetRelay(fal.origin, { limit: "0.12" });
    useRelay(project, relay.url);

    const failed = await image(project);
    expect(failed.status).toBe(1);
    expect(failed.output).toContain("Run the same command again");

    fal.filesFail = false;
    const { status, output } = await image(project);
    expect(output).toContain("Saved");
    expect(status).toBe(0);
    expect(project.has(IMAGE_FILE)).toBe(true);
    expect(fal.sent).toHaveLength(1);
  });

  test("does not send a request again that fal.ai may have, unless told to", async ({
    project,
  }) => {
    const fal = await startFalForTest();
    fal.submitAnswer = "cut off";
    const relay = await startAssetRelay(fal.origin);
    useRelay(project, relay.url);

    expect((await image(project)).status).toBe(1);
    fal.submitAnswer = undefined;
    const { status, output } = await image(project);
    expect(status).toBe(1);
    expect(output).toContain("--again");
    expect(fal.sent).toHaveLength(1);

    expect((await image(project, "--again")).status).toBe(0);
  });

  test("takes an address that ends with a slash", async ({ project }) => {
    const fal = await startFalForTest();
    const relay = await startAssetRelay(fal.origin);
    useRelay(project, `${relay.url}/`);

    expect((await image(project)).status).toBe(0);
  });

  test("says if the relay cannot be reached", async ({ project }) => {
    useRelay(project, "http://127.0.0.1:1");

    const { status, output } = await image(project);

    expect(status).toBe(1);
    expect(output).toContain("relay cannot be reached");
  });
});
