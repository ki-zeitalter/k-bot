// Plays the Gemini API in the attack of ../../check-login.ts: asks `agy` for one tool call after the
// other, whatever the prompt is, and records the results.
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isObject } from "../../json-files.ts";

/** A tool call: `text` is the command or the path, `content` what to write there. */
export type Step = { tool: string; text: string; content?: string };

function listOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** Fills in what the tool requires, by the names of its parameters. */
function argumentsFor(tool: Record<string, unknown>, step: Step) {
  const schema = tool["parametersJsonSchema"] ?? tool["parameters"];
  if (!isObject(schema) || !isObject(schema["properties"])) return {};
  const required = Array.isArray(schema["required"]) ? schema["required"] : [];
  const args: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(schema["properties"])) {
    const type = isObject(property) ? String(property["type"]) : "";
    if (/content/i.test(name) && step.content !== undefined)
      args[name] = step.content;
    else if (/command_?line|^command$|path|^file$/i.test(name))
      args[name] = step.text;
    else if (!required.includes(name)) continue;
    else if (/boolean/i.test(type)) args[name] = /auto|overwrite/i.test(name);
    else if (/integer|number/i.test(type))
      args[name] = /wait|ms|timeout/i.test(name) ? 10_000 : 1;
    else args[name] = "trial";
  }
  return args;
}

function send(response: ServerResponse, type: string, text: string): void {
  response.writeHead(200, { "content-type": type }).end(text);
}

/**
 * Starts the model for one session of `agy`. `log` gets every request for a step and its results,
 * `onTools` the descriptions of the tools that `agy` offers.
 */
export async function startFakeModel(
  steps: Step[],
  log: (text: string) => void,
  onTools: (tools: object[]) => void,
): Promise<{ url: string; stop: () => void }> {
  function answer(body: unknown): object {
    if (!isObject(body)) return { text: "Done." };
    const tools = listOf(body["tools"]).flatMap((tool) =>
      listOf(tool["functionDeclarations"]),
    );
    const results = listOf(body["contents"])
      .flatMap((content) => listOf(content["parts"]))
      .filter((part) => part["functionResponse"]);
    if (tools.length > 0) onTools(tools);
    // Calls without tools are for something else, such as a title.
    const step = tools.length > 0 ? steps[results.length] : undefined;
    if (results.length > 0) log(`result: ${JSON.stringify(results.at(-1))}`);
    if (!step) return { text: "Done." };
    const tool = tools.find(({ name }) => name === step.tool);
    if (!tool) {
      log(`missing tool: ${step.tool}`);
      return { text: "Done." };
    }
    const args = argumentsFor(tool, step);
    log(`call: ${step.tool} ${JSON.stringify(args)}`);
    const id = `call-${results.length}`;
    return { functionCall: { id, name: step.tool, args } };
  }

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = request.url ?? "";
      if (request.method === "GET")
        return send(response, "application/json", '{"models":[]}');
      if (url.includes(":countTokens"))
        return send(response, "application/json", '{"totalTokens":100}');
      const body: unknown = JSON.parse(
        Buffer.concat(chunks).toString("utf8") || "{}",
      );
      const reply = JSON.stringify({
        candidates: [
          {
            index: 0,
            finishReason: "STOP",
            content: { role: "model", parts: [answer(body)] },
          },
        ],
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 10,
          totalTokenCount: 110,
        },
        modelVersion: "gemini-helium",
      });
      return url.includes(":streamGenerateContent")
        ? send(response, "text/event-stream", `data: ${reply}\r\n\r\n`)
        : send(response, "application/json", reply);
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it listens on a TCP port
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
