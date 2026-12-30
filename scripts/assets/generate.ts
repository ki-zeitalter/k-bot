// Generates an image, model, texture or sound on fal.ai, within the limit of the Git branch:
//
//   node scripts/assets/generate.ts <asset> --model=<ID> [--prompt=<text>]
//     [--setting=<name>=<value> …] [--file=<name>=<path> …] [--again]
//
// In a run of the factory, ASSET_RELAY_URL names a relay that has the key and the limit instead.
//
// docs/assets.md explains the options, the limit and what happens after an interruption.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Step } from "./asset-data.ts";
import { dataFile, readRecord, recordSteps, saveSteps } from "./asset-steps.ts";
import { runCommand, UsageError } from "./command.ts";
import { readKey, readLimit, SPENDING_FILE } from "./fal-config.ts";
import {
  connectToFal,
  connectToRelay,
  download,
  isFree,
  listFiles,
  RequestFailed,
  type Fal,
} from "./fal.ts";
import {
  completeSettings,
  findGenerator,
  type Generator,
} from "./generators.ts";
import { readRequestFiles } from "./request-files.ts";
import {
  formatPrice,
  openSpending,
  toMicros,
  type Unfinished,
} from "./spending.ts";

/** Ignored by Git. */
const RAW = "assets-raw";

const USAGE =
  "npm run assets:generate -- <asset> --model=<ID> [--prompt=<text>] [--setting=<name>=<value> …] [--file=<name>=<path> …] [--again]";

function parseName(positionals: string[]): string {
  const [asset, ...others] = positionals;
  if (!asset || others.length > 0) throw new UsageError("Name one asset.");
  if (!/^[a-z\d]+(-[a-z\d]+)*$/.test(asset))
    throw new UsageError(`"${asset}" is not a name such as supply-crate`);
  return asset;
}

/** Splits `name=value`. */
function parsePair(option: string, pair: string): [string, string] {
  const at = pair.indexOf("=");
  if (at < 1)
    throw new UsageError(`--${option} needs a name and a value: ${pair}`);
  return [pair.slice(0, at), pair.slice(at + 1)];
}

/** Numbers, true, false, lists and objects are JSON; everything else is a text. */
function parseValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function checkPrompt(model: string, generator: Generator, prompt: string) {
  if (generator.promptField && !prompt.trim())
    throw new UsageError(`${model} needs a --prompt.`);
  if (!generator.promptField && prompt)
    throw new UsageError(`${model} takes no prompt.`);
}

/** What the arguments ask for. */
function parseRequest() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      model: { type: "string" },
      prompt: { type: "string", default: "" },
      setting: { type: "string", multiple: true, default: [] },
      file: { type: "string", multiple: true, default: [] },
      again: { type: "boolean", default: false },
    },
  });
  const asset = parseName(positionals);
  const { model, prompt, again } = values;
  if (!model) throw new UsageError("Name a model with --model.");
  const generator = findGenerator(model);
  checkPrompt(model, generator, prompt);
  const settings = completeSettings(
    generator,
    Object.fromEntries(
      values.setting.map((pair) => {
        const [name, value] = parsePair("setting", pair);
        return [name, parseValue(value)];
      }),
    ),
  );
  const files = readRequestFiles(
    generator,
    values.file.map((pair) => {
      const [name, path] = parsePair("file", pair);
      return { name, path };
    }),
  );
  const withPrompt = {
    ...settings,
    ...(generator.promptField && { [generator.promptField]: prompt }),
  };
  return {
    asset,
    model,
    generator,
    again,
    prompt,
    settings: { ...settings, ...files.names },
    input: { ...withPrompt, ...files.embedded },
    /** For the estimate */
    inputWithoutFiles: { ...withPrompt, ...files.placeholders },
    earlierSteps: files.steps,
    unknownFiles: files.unknown,
  };
}

type AssetRequest = ReturnType<typeof parseRequest>;

/** The limit is one per branch. */
function readBranch(): string {
  const branch = execFileSync("git", ["branch", "--show-current"], {
    encoding: "utf8",
  }).trim();
  if (!branch || branch === "main")
    throw new Error(
      `Assets are generated on a branch of their own, not ${branch ? "on main" : "without a branch"}. Create one first.`,
    );
  return branch;
}

/** Throws if the price is unknown or too high. */
async function findPrice(
  fal: Fal,
  { model, inputWithoutFiles, generator: { maxPrice } }: AssetRequest,
) {
  const estimate = await fal.estimate(model, inputWithoutFiles);
  const dollars = estimate ?? maxPrice;
  if (dollars === undefined)
    throw new Error(
      `The price of ${model} is unknown: fal.ai has no estimate, and the model list no maximum. Nothing was sent.`,
    );
  const micros = toMicros(dollars);
  if (maxPrice !== undefined && micros > toMicros(maxPrice))
    throw new Error(
      `This request costs ${formatPrice(micros)}, more than the maximum of the model list, ${formatPrice(toMicros(maxPrice))}. Nothing was sent.`,
    );
  return { micros, isEstimate: estimate !== undefined };
}

/** The same for the same command, as long as its files do not change. */
const fingerprintOf = ({ asset, model, input }: AssetRequest) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        asset,
        model,
        Object.entries(input).toSorted(([a], [b]) => (a < b ? -1 : 1)),
      ]),
    )
    .digest("hex");

/** A folder of its own for each result: attempts never overwrite each other. */
function createResultFolder(asset: string, model: string): string {
  const name = model.split("/").at(-1) ?? model;
  const parent = join(RAW, asset);
  mkdirSync(parent, { recursive: true });
  const numbers = readdirSync(parent).map(
    (entry) => Number.parseInt(entry, 10) || 0,
  );
  const folder = join(parent, `${Math.max(0, ...numbers) + 1}-${name}`);
  mkdirSync(folder);
  return folder;
}

function saveResult(
  { asset, model, generator, prompt, settings, earlierSteps }: AssetRequest,
  files: { name: string; content: Uint8Array }[],
) {
  const folder = createResultFolder(asset, model);
  for (const { name, content } of files) {
    writeFileSync(join(folder, name), content);
    console.log(`Saved ${join(folder, name)}`);
  }
  const step: Step = {
    generator: generator.name,
    model,
    date: new Date().toISOString().slice(0, 10),
    prompt,
    settings,
  };
  const steps = [...earlierSteps, step];
  saveSteps(folder, steps);
  const problems = recordSteps(asset, generator.kind, steps);
  for (const problem of problems) console.log(`${dataFile(asset)}: ${problem}`);
}

/** Where requests are sent and booked. */
type Account = {
  fal: Fal;
  spending: ReturnType<typeof openSpending>;
  /** What requests are booked on: the branch, or the relay of this run. */
  name: string;
  /** Throws if the request must not be sent. Amounts are in millionths of a dollar. */
  price: (request: AssetRequest) => Promise<{ price: number; limit: number }>;
  showTotal: () => void;
};

function openBranch(): Account {
  const branch = readBranch();
  const fal = connectToFal(readKey());
  const spending = openSpending(SPENDING_FILE);
  return {
    fal,
    spending,
    name: branch,
    async price(request) {
      const limit = toMicros(readLimit(branch));
      const { micros, isEstimate } = await findPrice(fal, request);
      console.log(
        `Price: ${isEstimate ? "" : "at most "}${formatPrice(micros)}`,
      );
      return { price: micros, limit };
    },
    showTotal() {
      console.log(
        `Spent on the branch ${branch}: ${formatPrice(spending.spentOn(branch))}`,
      );
    },
  };
}

/** The relay alone knows prices and limit. The record here is only for resuming requests. */
function openRelay(url: string): Account {
  mkdirSync(RAW, { recursive: true });
  return {
    fal: connectToRelay(url),
    spending: openSpending(join(RAW, "requests.sqlite")),
    name: url,
    price: () => Promise.resolve({ price: 0, limit: 0 }),
    showTotal: () => {},
  };
}

/** Books the request before it is sent. */
async function bookAndSend(
  request: AssetRequest,
  { fal, spending, name, price }: Account,
  replaces?: number,
): Promise<Required<Unfinished>> {
  const id = spending.book({
    branch: name,
    fingerprint: fingerprintOf(request),
    ...(await price(request)),
    replaces,
  });
  if (id === undefined)
    throw new Error(
      `This request would exceed the limit, so it was not sent. The developer can raise the limit on their computer: scripts/agent-container fal-limit ${name} <amount>`,
    );
  try {
    const tracking = await fal.send(request.model, request.input);
    spending.markSent(id, tracking);
    return { id, tracking };
  } catch (error) {
    if (error instanceof RequestFailed) spending.giveUp(id, error.isFree);
    throw error;
  }
}

async function finish(
  request: AssetRequest,
  { id, tracking }: Required<Unfinished>,
  { fal, spending }: Account,
) {
  try {
    const result = await fal.waitForResult(tracking);
    const files = await Promise.all(listFiles(result).map(download));
    if (files.length === 0)
      throw new RequestFailed("The result of fal.ai has no files.", false);
    const isSaved = spending.finish(id, () => {
      saveResult(request, files);
    });
    if (!isSaved) console.log("Another process has saved this result already.");
  } catch (error) {
    if (!(error instanceof RequestFailed))
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nRun the same command again to resume the request. It is not paid again.`,
        { cause: error },
      );
    spending.giveUp(id, isFree(error, request.generator));
    throw error;
  }
}

await runCommand(USAGE, async () => {
  const request = parseRequest();
  // Before anything is paid
  readRecord(request.asset);
  const relay = process.env["ASSET_RELAY_URL"];
  const account = relay ? openRelay(relay) : openBranch();
  for (const path of request.unknownFiles)
    console.log(
      `${path}: unknown how it was made. If it was generated, add its steps to asset.json yourself.`,
    );
  try {
    const unfinished = account.spending.findUnfinished(
      account.name,
      fingerprintOf(request),
    );
    if (unfinished && !unfinished.tracking && !request.again)
      throw new Error(
        "The same request was interrupted while it was sent, or another process is sending it. fal.ai may have it, so it stays booked. To send and pay it again, add --again.",
      );
    const sent = unfinished?.tracking
      ? { id: unfinished.id, tracking: unfinished.tracking }
      : await bookAndSend(request, account, unfinished?.id);
    await finish(request, sent, account);
  } finally {
    account.showTotal();
  }
});
