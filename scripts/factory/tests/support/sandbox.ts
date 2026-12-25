#!/usr/bin/env node
// Stand-in for the factory container; the contract is in ../../sandbox.ts. It isolates nothing
// except the environment: like a container, the command sees only the variables passed on by name.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  options: {
    mount: { type: "string" },
    cwd: { type: "string" },
    env: { type: "string", multiple: true, default: [] },
  },
  allowPositionals: true,
});
const [command = "", ...args] = positionals;

const home = mkdtempSync(join(tmpdir(), "factory-sandbox-home-"));
const env: NodeJS.ProcessEnv = {
  PATH: process.env["PATH"],
  HOME: home,
  GIT_CONFIG_NOSYSTEM: "1",
};
for (const name of values.env) env[name] = process.env[name];

const { status } = spawnSync(command, args, {
  cwd: values.cwd,
  env,
  stdio: "inherit",
});
rmSync(home, { recursive: true, force: true });
process.exitCode = status ?? 1;
