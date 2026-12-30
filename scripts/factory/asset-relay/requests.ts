// Decides which requests of the agent go to fal.ai: those to a model of the model list, with
// settings that keep the price below the list's maximum, and without anything fal.ai would fetch.
import {
  checkPrompt,
  completeSettings,
  containsAddress,
  readGenerators,
  type Generator,
} from "../../assets/generators.ts";
import { PLACEHOLDER } from "../../assets/request-files.ts";
import { toMicros } from "../../assets/spending.ts";
import { isObject, type JsonObject } from "../json-files.ts";
import { hasOnlySafeFiles } from "./embedded-files.ts";

/** An answer in the form of fal.ai's errors. Its message is for the agent only, never for the log. */
export class Refusal extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** A request to fal.ai, put together from what was checked. */
export type AssetRequest = {
  model: string;
  generator: Generator;
  /** In millionths of a dollar. */
  maxPrice: number;
  input: JsonObject;
  /** For the estimate, which refuses embedded files. */
  inputWithoutFiles: JsonObject;
};

/**
 * The list beside this code, which comes from `main`. The agent's copy of the repo has another one,
 * which it could have changed.
 */
const generators = readGenerators(
  new URL("../../assets/generators.json", import.meta.url),
);

function parseBody(text: string): JsonObject {
  try {
    const body: unknown = JSON.parse(text);
    if (isObject(body)) return body;
  } catch {
    // Not JSON.
  }
  throw new Refusal("The body is not a JSON object.");
}

/** The shared checks of the script say in their errors what is wrong. */
function orRefuse<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : String(error));
  }
}

function readPrompt(input: JsonObject, field: string): string {
  const prompt = input[field] ?? "";
  if (typeof prompt !== "string")
    throw new Refusal(`"${field}" must be a text.`);
  return prompt;
}

/** Throws a `Refusal` if the request must not be passed on. */
export function readRequest(path: string, body: string): AssetRequest {
  const model = path.slice(1);
  const generator = generators.get(model);
  if (generator?.maxPrice === undefined)
    throw new Refusal(
      "The relay allows only models that the model list of main has, with a maximum price.",
      403,
    );
  const input = parseBody(body);
  const { files: fileSettings = [], promptField } = generator;
  const prompt = promptField ? readPrompt(input, promptField) : "";
  orRefuse(() => checkPrompt(model, generator, prompt));
  const entries = Object.entries(input);
  const files = entries.filter(([name]) => fileSettings.includes(name));
  const others = entries.filter(([name]) => !fileSettings.includes(name));
  const wrongFile = files.find(
    ([name, value]) => !hasOnlySafeFiles(name, value),
  );
  if (wrongFile)
    throw new Refusal(
      `"${wrongFile[0]}" must be a file inside the request, of a type the script knows, that names no other files.`,
    );
  if (containsAddress(others))
    throw new Refusal(
      "The relay allows no addresses and no files in other settings or in the prompt.",
    );
  const settings = others.filter(([name]) => name !== promptField);
  const withoutFiles = {
    ...orRefuse(() =>
      completeSettings(generator, Object.fromEntries(settings)),
    ),
    ...(promptField && { [promptField]: prompt }),
  };
  return {
    model,
    generator,
    maxPrice: toMicros(generator.maxPrice),
    input: { ...withoutFiles, ...Object.fromEntries(files) },
    inputWithoutFiles: {
      ...withoutFiles,
      ...Object.fromEntries(
        files.map(([name, value]) => [
          name,
          Array.isArray(value) ? value.map(() => PLACEHOLDER) : PLACEHOLDER,
        ]),
      ),
    },
  };
}
