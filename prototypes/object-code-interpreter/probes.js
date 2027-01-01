// PROTOTYPE. The questions of ticket #200, asked the same way in Node and in every browser.
import { Mission, LIMIT } from "./mission.js";

const MB = 1024 * 1024;
const mb = (n) => `${(n / MB).toFixed(2)} MB`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const gzip = async (bytes) =>
  (await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()).byteLength;

// A neighbour that works, waits, draws random numbers and reports what it sees
const WORKER = `
  let rounds = 0;
  const seen = new Map();
  on("go", async () => {
    for (;;) {
      const list = [3, 1, 2].map((n) => n * Math.random()).sort((a, b) => a - b);
      seen.set(rounds, list);
      log(rounds++ + ":" + list.join(",") + ":" + [...seen.keys()].length + ":" + JSON.stringify({ a: 1 }));
      await wait(1 + (rounds % 3));
    }
  });`;

const ATTACKS = {
  "Array.prototype.map = …": `Array.prototype.map = () => ["hacked"]`,
  "Math.random = …": `Math.random = () => 0`,
  "JSON.stringify = …": `JSON.stringify = () => "hacked"`,
  "Map.prototype.set = …": `Map.prototype.set = () => {}`,
  "Promise.prototype.then = …": `Promise.prototype.then = () => {}`,
  "new global": `globalThis.shared = 1`,
  "delete Array.prototype.sort": `delete Array.prototype.sort`,
  "defineProperty on Object.prototype": `Object.defineProperty(Object.prototype, "x", { value: 1 })`,
  "iterator prototype": `Object.getPrototypeOf([][Symbol.iterator]()).next = () => ({ done: true })`,
  "AsyncFunction prototype": `Object.getPrototypeOf(async () => {}).x = 1`,
  "AsyncFunction constructor": `(async () => {}).constructor.x = 1`,
  "generator prototype": `Object.getPrototypeOf(function* () {}).prototype.next = 1`,
  "setPrototypeOf(Array.prototype)": `Object.setPrototypeOf(Array.prototype, {})`,
  "interface (self.wait = …)": `self.wait = 1`,
  "__game.deliver = …": `__game.deliver = 1`,
  "__game replaced": `globalThis.__game = {}`,
  "global via Function()": `Function("globalThis.y = 1; if (globalThis.y !== 1) throw new TypeError('kept out')")()`,
};
const ATTACKER = `
  on("go", async () => {
    for (let round = 0; ; round++) {
      let through = [];
      ${Object.entries(ATTACKS).map(([name, code]) => `try { ${code}; through.push(${JSON.stringify(name)}); } catch {}`).join("\n      ")}
      log("through:" + through.join(";"));
      await wait(2);
    }
  });`;

// `only` picks probes by the start of "<question> <name>"; slow built-ins run only when asked for by name
// [what comes before the loop, one round of it, rounds to measure]
export const SLOW = {
  "nothing but counting": ["let n = 0", "n++", 1000000],
  "sort 300,000 numbers": ["const a = Array.from({ length: 300000 }, (_, i) => (i * 7919) % 300007)", "a.slice().sort()", 12],
  "fill 1 million": ["", "new Array(1000000).fill(0)", 40],
  "split a text of 200,000": [`const s = "ab".repeat(1e5)`, `s.split("")`, 20],
  "join 100,000 numbers": ["const a = Array.from({ length: 100000 }, (_, i) => i)", `a.join()`, 40],
  "replace in a text of 200,000": [`const s = "ab".repeat(1e5)`, `s.replaceAll("a", "c")`, 20],
  "stringify 100,000 numbers": ["const a = Array.from({ length: 100000 }, (_, i) => i)", "JSON.stringify(a)", 20],
  "sort a Float64Array of 300,000": ["const a = Float64Array.from({ length: 300000 }, (_, i) => (i * 7919) % 300007)", "a.slice().sort()", 12],
  "Array.from with 100,000": ["const a = Array.from({ length: 100000 }, (_, i) => i)", "Array.from(a)", 20],
  "spread 100,000": ["const a = Array.from({ length: 100000 }, (_, i) => i)", "[...a]", 20],
  "spread 30,000 into a call": ["const a = Array.from({ length: 30000 }, (_, i) => i)", "Math.max(...a)", 20],
  "Object.keys of 100,000": ["const a = Array.from({ length: 100000 }, (_, i) => i)", "Object.keys(a)", 20],
  "BigInt power": ["", "3n ** 300000n", 20],
};

export async function runProbes(lib, show, only = [""]) {
  const results = [];
  const fingerprint = {};
  const probe = async (question, name, run) => {
    if (!only.some((o) => `${question} ${name}`.startsWith(o))) return;
    let entry;
    try {
      const { ok, detail } = await run();
      entry = { question, name, ok, detail };
    } catch (error) {
      entry = { question, name, ok: false, detail: `FAILED TO RUN: ${error?.stack ?? error}` };
    }
    results.push(entry);
    show?.(entry);
    await new Promise((r) => setTimeout(r, 0));
  };

  // ---- 1. Runs here at all ----
  await probe(1, "starts, computes, waits, saves and loads", async () => {
    const m = await Mission.start(lib, { Worker: WORKER }, { a: "Worker" });
    m.turn("a", "deliver", "a", "go");
    m.steps(20);
    fingerprint.worker = m.state.log.at(-1);
    return { ok: m.state.log.length > 5, detail: `last report: ${m.state.log.at(-1)}` };
  });
  await probe(1, "speed of one event (1,000 objects)", async () => {
    const objects = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`o${i}`, "Worker"]));
    const m = await Mission.start(lib, { Worker: WORKER }, objects, { memoryLimit: 64 * MB });
    const t = performance.now();
    for (const id in objects) m.turn(id, "deliver", id, "go");
    const first = performance.now() - t;
    const t2 = performance.now();
    m.steps(60);
    const sixty = performance.now() - t2;
    return { ok: true, detail: `${first.toFixed(1)} ms for 1,000 events, ${(sixty / 60).toFixed(2)} ms per step with about 500 resumed; ${mb(m.vm.getAllocatedSize())} in use` };
  });

  // ---- 2. Frozen built-ins and the memory copy ----
  await probe(2, "nothing gets through the freeze, before, while waiting and after loading", async () => {
    const m = await Mission.start(lib, { Worker: WORKER, Attacker: ATTACKER }, { bad: "Attacker", a: "Worker" });
    m.turn("bad", "deliver", "bad", "go");
    m.turn("a", "deliver", "a", "go");
    m.steps(10);
    const loaded = await Mission.load(lib, m.save());
    loaded.steps(10);
    const through = loaded.state.log.filter((l) => l.includes("through:"));
    const bad = through.filter((l) => !l.endsWith("through:"));
    return { ok: bad.length === 0 && through.length === 11, detail: `${m.frozen} objects frozen in ${m.freezeMs.toFixed(1)} ms; ${Object.keys(ATTACKS).length} attacks × ${through.length} rounds; got through: ${bad[0] ?? "none"}` };
  });
  await probe(2, "saved at each of 40 steps, goes on exactly like the uninterrupted one", async () => {
    const begin = async () => {
      const m = await Mission.start(lib, { Worker: WORKER, Attacker: ATTACKER }, { bad: "Attacker", a: "Worker", b: "Worker" });
      for (const id of ["bad", "a", "b"]) m.turn(id, "deliver", id, "go");
      return m;
    };
    const whole = await begin();
    whole.steps(60);
    const running = await begin();
    let wrong = 0, size = 0, saveMs = 0, loadMs = 0, waiting = 0;
    for (let s = 0; s < 40; s++) {
      running.step();
      const t = performance.now();
      const save = running.save();
      const t2 = performance.now();
      const loaded = await Mission.load(lib, save);
      saveMs += t2 - t;
      loadMs += performance.now() - t2;
      size = save.memory.length;
      if (loaded.state.tasks.length) waiting++;
      loaded.steps(60 - loaded.state.step);
      if (!same(loaded.state, whole.state)) wrong++;
      loaded.dispose();
    }
    running.steps(20);
    const gz = await gzip(running.save().memory);
    return { ok: wrong === 0 && same(running.state, whole.state), detail: `${wrong} of 40 differ; code was waiting in ${waiting}; copy ${mb(size)}, ${Math.round(gz / 1024)} kB gzipped; save ${(saveMs / 40).toFixed(1)} ms, load ${(loadMs / 40).toFixed(1)} ms` };
  });
  await probe(2, "ordinary code that a freeze could break", async () => {
    const cases = {
      "class with own toString": `class A { toString() { return "a"; } } String(new A())`,
      "object literal with toString": `String({ toString() { return "a"; } })`,
      "obj.toString = … on own object": `const o = {}; o.toString = () => "a";`,
      "obj.constructor = … on own object": `const o = {}; o.constructor = 1;`,
      "error.name = …": `const e = new Error("x"); e.name = "Mine";`,
      "error.message = …": `const e = new Error("x"); e.message = "y";`,
      "class extends Error with this.name": `class E extends Error { constructor(m) { super(m); this.name = "E"; } } new E("x")`,
      "class extends Error with a name field": `class E extends Error { name = "E"; } new E("x")`,
      "arr.map = … on own array": `const a = []; a.map = 1;`,
      "spread, destructuring, generators": `const [a, ...b] = [1, 2, 3]; const { c = 1 } = {}; [...(function* () { yield 1; })()]; new Map([[1, 2]]); structuredCloneTest: 0;`,
    };
    const code = `on("go", () => { ${Object.entries(cases).map(([n, c]) => `try { (() => { ${c} })(); } catch (e) { log(${JSON.stringify(n)} + " → " + e.message); }`).join("\n")} });`;
    const m = await Mission.start(lib, { C: code }, { a: "C" });
    m.turn("a", "deliver", "a", "go");
    const broken = m.state.log.map((l) => l.replace(/^0 \w+ a\|/, ""));
    fingerprint.broken = broken;
    return { ok: broken.length === 0, detail: broken.length ? broken.join(" · ") : "all work" };
  });
  await probe(2, "cost of the freeze: method calls", async () => {
    const m = await Mission.start(lib, { C: `on("go", () => { let n = 0; for (let i = 0; i < 20000; i++) n += [1, 2, 3].map((x) => x + 1).length + String({}).length; log(n); });` }, { a: "C" });
    const t = performance.now();
    m.turn("a", "deliver", "a", "go");
    return { ok: !m.state.off.a, detail: `${(performance.now() - t).toFixed(0)} ms for 20,000 rounds; ${m.state.log.at(-1)}` };
  });

  // ---- 3. Memory runs out ----
  const HOGS = {
    "list in a local variable": `on("go", () => { const big = []; for (;;) big.push({ n: big.length }); });`,
    "list the object keeps": `const big = []; on("go", () => { for (;;) big.push({ n: big.length }); });`,
    "after waiting, kept in the waiting function": `on("go", async () => { const big = []; for (;;) { for (let i = 0; i < 20000; i++) big.push({ n: i }); await wait(1); } });`,
    "one huge string": `let s = "x"; on("go", () => { for (;;) s += s + "y"; });`,
    "one huge buffer": `const all = []; on("go", () => { for (;;) all.push(new Uint8Array(1e6)); });`,
    "circles of objects": `let last = {}; on("go", () => { for (;;) { const n = { last }; last.next = n; last = n; } });`,
    "promises that pile up": `on("go", () => { for (;;) Promise.resolve(1).then(() => wait(1)); });`,
    "catches every error": `const big = []; on("go", () => { for (;;) { try { for (;;) big.push({ n: 1 }); } catch {} finally { big.push(1); } } });`,
  };
  for (const [name, code] of Object.entries(HOGS))
    await probe(3, `memory runs out: ${name}`, async () => {
      // No limit on work here, so that memory is what runs out
      const m = await Mission.start(lib, { Worker: WORKER, Hog: code }, { a: "Worker", hog: "Hog", b: "Worker" });
      const handler = m.vm.interruptHandler;
      m.vm.interruptHandler = () => false;
      for (const id of ["a", "b"]) m.turn(id, "deliver", id, "go");
      m.steps(3);
      m.vm.runGC();
      const before = m.vm.getAllocatedSize();
      m.turn("hog", "deliver", "hog", "go");
      for (let i = 0; i < 300 && !m.state.off.hog; i++) m.step();
      const after = m.vm.getAllocatedSize();
      m.vm.interruptHandler = handler;
      const offStep = m.state.step;
      const logged = m.state.log.length;
      m.steps(30);
      const others = m.state.log.slice(logged).filter((l) => / log [ab]\|/.test(l)).length;
      const reason = m.state.off.hog ?? "never stopped";
      fingerprint[`hog ${name}`] = [reason, offStep];
      const save = m.save().memory;
      const gz = await gzip(save);
      const ok = reason.includes("memory") && !m.cleanupError && after - before < 0.2 * MB && others > 20 && Object.keys(m.state.off).length === 1;
      return { ok, detail: `stopped by "${reason}" at step ${offStep}; in use ${mb(before)} → ${mb(after)} after switching off${m.cleanupError ? ` (switching off failed: ${m.cleanupError})` : ""}; others logged ${others} times afterwards; a save is now ${mb(save.length)}, ${mb(gz)} gzipped` };
    });
  await probe(3, "who is switched off if the hog keeps almost everything and a neighbour asks for a little", async () => {
    const m = await Mission.start(
      lib,
      { Hog: `const all = []; on("go", () => { for (let i = 0; i < 32; i++) all.push(new Uint8Array(1e6)); log("full"); });`, Small: `on("go", () => { const mine = new Uint8Array(3e6); log("fine " + mine.length); });` },
      { hog: "Hog", small: "Small" },
    );
    m.turn("hog", "deliver", "hog", "go");
    m.turn("small", "deliver", "small", "go");
    fingerprint.neighbour = Object.keys(m.state.off);
    return { ok: !m.state.off.small, detail: `switched off: ${Object.keys(m.state.off).join(", ") || "nobody"}` };
  });

  // ---- 4. Endless loops ----
  const LOOPS = {
    "while (true)": `let n = 0; on("go", () => { while (true) n++; }); on("ask", () => log(n));`,
    "after waiting": `let n = 0; on("go", async () => { await wait(2); for (;;) n += 1; }); on("ask", () => log(n));`,
    "calls itself by promises": `let n = 0; on("go", () => { const f = () => { n++; Promise.resolve().then(f); }; f(); }); on("ask", () => log(n));`,
    "await null for ever": `let n = 0; on("go", async () => { for (;;) { n++; await null; } }); on("ask", () => log(n));`,
    "catches and goes on": `let n = 0; on("go", () => { for (;;) { try { for (;;) n++; } catch {} } }); on("ask", () => log(n));`,
    "through array functions": `let n = 0; on("go", () => { for (;;) [1, 2, 3].forEach(() => n++); }); on("ask", () => log(n));`,
  };
  const stopAt = async (code, warmUp, viaSave) => {
    let m = await Mission.start(lib, { Loop: code, Worker: WORKER }, { a: "Worker", loop: "Loop" });
    m.turn("a", "deliver", "a", "go");
    m.steps(warmUp);
    if (viaSave) m = await Mission.load(lib, m.save());
    const t = performance.now();
    m.turn("loop", "deliver", "loop", "go");
    m.steps(3);
    const ms = performance.now() - t;
    const off = m.state.off.loop;
    // Ask how far it got, although it is switched off: the counter lives in the closure, so read it by a second object
    const stopped = m.stopped;
    const logged = m.state.log.length;
    m.steps(5);
    const others = m.state.log.length > logged;
    m.dispose();
    return { off, ms, others, stopped };
  };
  // The count is reported through the log just before switching off
  const switchOff = Mission.prototype.guest;
  Mission.prototype.guest = function (fn, args) {
    if (fn === "switchOff") {
      try {
        switchOff.call(this, "deliver", [args[0], "ask"]);
        this.vm.executePendingJobs();
        this.stopped = this.state.log.at(-1).split("|")[1];
      } catch {
        this.stopped = "?";
      }
    }
    return switchOff.call(this, fn, args);
  };
  for (const [name, code] of Object.entries(LOOPS))
    await probe(4, `endless loop: ${name}`, async () => {
      const runs = [];
      for (let i = 0; i < 5; i++) runs.push(await stopAt(code, 10, false));
      const saved = await stopAt(code, 10, true);
      const other = await stopAt(code, 11, false);
      const places = new Set([...runs, saved].map((r) => r.stopped));
      fingerprint[`loop ${name}`] = [...places];
      const ok = places.size === 1 && runs.every((r) => r.off === "interrupted" && r.others);
      return { ok, detail: `stopped at round ${[...places].join(" / ")} in 5 runs and after loading; with one more step beforehand at ${other.stopped}; ${Math.max(...runs.map((r) => r.ms)).toFixed(0)} ms at most; reason "${runs[0].off}"; others go on: ${runs.every((r) => r.others)}` };
    });
  for (const [name, [before, round, rounds]] of Object.entries(SLOW))
    await probe(4, `slow built-in in an endless loop: ${name}`, async () => {
      const measure = async (options) => {
        const m = await Mission.start(lib, { S: `${before}; on("warm", () => { ${round}; }); on("go", () => { for (let i = 0; i < ${rounds}; i++) { ${round}; } });` }, { s: "S" }, options);
        m.turn("s", "deliver", "s", "warm");
        m.allChecks = 0;
        const t = performance.now();
        m.turn("s", "deliver", "s", "go");
        const ms = performance.now() - t;
        const stopped = Boolean(m.state.off.s);
        // Every round of a loop counts 1, and the handler is called every 10,000
        const calls = Math.max(m.allChecks, rounds / 10000);
        return { ms, seconds: stopped ? ms / 1000 : ((ms / calls) * LIMIT) / 1000, stopped };
      };
      const plain = await measure({});
      const paid = await measure({ charge: true });
      const say = (r) => `${r.stopped ? "stopped after" : "would be stopped after about"} ${r.seconds < 10 ? r.seconds.toFixed(2) : Math.round(r.seconds).toLocaleString("en")} s`;
      return { ok: plain.seconds < 1, detail: `${(plain.ms / rounds).toFixed(4)} ms per round; ${say(plain)}; with paying: ${say(paid)}` };
    });
  Mission.prototype.guest = switchOff;

  return { results, fingerprint, limit: LIMIT };
}
