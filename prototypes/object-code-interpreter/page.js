// PROTOTYPE. Runs the probes on the page and shows a result to copy into the ticket.
import "./polyfill.js";
import { QuickJS } from "quickjs-wasi";
import { runProbes } from "./probes.js";
const $ = (id) => document.getElementById(id);
const lines = [navigator.userAgent];
const show = (r) => {
  const li = document.createElement("li");
  li.className = r.ok ? "ok" : "no";
  li.textContent = `Question ${r.question}: ${r.name}`;
  const small = document.createElement("small");
  small.textContent = r.detail;
  li.append(small);
  $("list").append(li);
  lines.push(`${r.question} ${r.ok ? "yes" : "NO "} ${r.name} | ${r.detail}`);
  $("text").value = lines.join("\n");
};
addEventListener("error", (e) => ($("status").textContent = `Failed: ${e.message}`));
addEventListener("unhandledrejection", (e) => ($("status").textContent = `Failed: ${e.reason?.stack ?? e.reason}`));
const bytes = Uint8Array.from(atob(window.PROTOTYPE.wasm), (c) => c.charCodeAt(0));
const wasm = await WebAssembly.compile(bytes);
const { fingerprint } = await runProbes({ QuickJS, wasm, guest: window.PROTOTYPE.guest }, show);
lines.push(JSON.stringify(fingerprint));
$("text").value = lines.join("\n");
$("status").textContent = "Done. Please copy the result into the ticket or the chat.";
$("copy").disabled = false;
$("copy").onclick = () => {
  $("text").select();
  (navigator.clipboard?.writeText($("text").value) ?? Promise.reject()).catch(() => document.execCommand("copy"));
};
window.done = true;
