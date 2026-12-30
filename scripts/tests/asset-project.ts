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
import { test as baseTest, vi } from "vitest";

// Each test starts several processes, which takes far longer on GitHub's runner.
vi.setConfig({ testTimeout: 30_000 });

/** A project folder of its own for each test, in which the commands run as real processes. */
function createProject() {
  const folder = mkdtempSync(join(tmpdir(), "assets-test-"));

  /** Replaces variables of the environment. By default, no command finds a real key or fal.ai. */
  const env: Record<string, string> = {
    HOME: folder,
    FAL_QUEUE_URL: "http://127.0.0.1:9",
    FAL_API_URL: "http://127.0.0.1:9",
  };

  /** Writes a file: a text or bytes as they are, another object as JSON, a number as an empty file of that many bytes. */
  function write(path: string, content: string | number | object) {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    if (typeof content === "number") {
      writeFileSync(file, "");
      truncateSync(file, content);
    } else {
      writeFileSync(
        file,
        typeof content === "string" || content instanceof Uint8Array
          ? content
          : JSON.stringify(content),
      );
    }
  }

  type Command =
    | "check"
    | "credits"
    | "generate"
    | "prepare"
    | "prepare-image"
    | "prepare-sound"
    | "turn";

  function start(command: Command, ...args: string[]) {
    const script = fileURLToPath(
      new URL(`../assets/${command}.ts`, import.meta.url),
    );
    const child = spawn(process.execPath, [script, ...args], {
      cwd: folder,
      env: { ...process.env, ...env },
    });
    let output = "";
    child.stdout.on("data", (data) => (output += String(data)));
    child.stderr.on("data", (data) => (output += String(data)));
    const finished = once(child, "close").then(() => ({
      status: child.exitCode,
      output,
    }));
    return { child, finished };
  }

  const run = (command: Command, ...args: string[]) =>
    start(command, ...args).finished;

  return {
    folder,
    env,
    write,
    start,
    run,
    addAsset(name: string, data: object, size = 10) {
      write(`assets/${name}/asset.json`, data);
      write(`assets/${name}/${name}.bin`, size);
    },
    readCredits: () => readFileSync(join(folder, "CREDITS.md"), "utf8"),
    path: (path: string) => join(folder, path),
    has: (path: string) => existsSync(join(folder, path)),
  };
}

export type Project = ReturnType<typeof createProject>;

export const test = baseTest.extend<{
  project: Project;
}>({
  project: async ({ onTestFinished }, use) => {
    const project = createProject();
    onTestFinished(() => {
      rmSync(project.folder, { recursive: true, force: true });
    });
    await use(project);
  },
});
