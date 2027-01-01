// PROTOTYPE. node run-node.mjs ["<question> <start of name>" …]
import { readFileSync } from "node:fs";
import { QuickJS } from "quickjs-wasi";
import { runProbes } from "./probes.js";
globalThis.CHARGE = process.env.CHARGE === "1"; // CHARGE=1: count by length in every probe
const url = (f) => new URL(f, import.meta.url);
const wasm = await WebAssembly.compile(readFileSync(url("node_modules/quickjs-wasi/quickjs.wasm")));
const { fingerprint } = await runProbes({ QuickJS, wasm, guest: readFileSync(url("guest.js"), "utf8") }, (r) =>
  console.log(`${r.question} ${r.ok ? "yes" : "NO "} ${r.name}\n        ${r.detail}`),
  process.argv.length > 2 ? process.argv.slice(2) : undefined,
);
console.log(`Node ${process.version}`, JSON.stringify(fingerprint, null, 1));
