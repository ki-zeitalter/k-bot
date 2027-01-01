// PROTOTYPE. Plays without a page, to see that the run does anything sensible: node check-play.mjs
import { makeMission } from "./mission.js";
import { createPlay, syntaxError } from "./play.js";
const idle = { x: 0, z: 0 };
async function go(title, prepare, seconds, script = () => idle, from) {
  const m = makeMission();
  prepare(m);
  const lines = [];
  const p = createPlay(m, { from, onSound() {}, onLog: (e) => lines.push(`${e.time.toFixed(1)} ${p?.byId?.(e.id)?.name ?? e.id ?? "game"} ${e.kind} ${e.name ?? ""} ${e.text} ${e.line ? `line ${e.line}` : ""} ${e.heard ? `-> ${e.heard}` : ""}`) });
  const t = performance.now();
  for (let i = 0; i < seconds * 60; i++) await p.step(script(p, i));
  console.log(`\n## ${title} ${((performance.now() - t) / seconds / 60).toFixed(2)} ms/step`, p.s.result, "guard", p.byId("guard-1").x.toFixed(1), p.byId("guard-1").z.toFixed(1), p.busyWith(p.byId("guard-1")), "| door", p.byId("door-1").moved.leaf?.x);
  console.log(lines.slice(0, 22).join("\n"));
}
await go("idle", () => {}, 12);
await go("seen by camera", () => {}, 9, undefined, { x: -1, z: -2.6 });
await go("button without, then with card", () => {}, 6, (p, i) => { if (i === 60) p.byId("card-1").holder = "android-1"; return { ...idle, use: i === 30 || i === 90 }; }, { x: 1, z: 2.5 });
await go("exit", () => {}, 2, undefined, { x: 6.5, z: 4.7 });
await go("endless", (m) => { m.definitions.siren.code = "on(MISSION_STARTED, () => {\n  while (true) {\n  }\n});"; }, 1);
console.log(syntaxError("on('a', () => {\n  foo(;\n});\nlog(1);"), syntaxError("function a() {\n  if (x) {\n}\nlog(1)"), syntaxError("log(1)"));
