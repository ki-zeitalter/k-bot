// PROTOTYPE. Just enough game around the interpreter: steps, waiting, limits, switching off, saving.
export const LIMIT = 200;
const clone = (v) => JSON.parse(JSON.stringify(v));

export class Mission {
  constructor(lib, options = {}) {
    this.lib = lib;
    this.checks = 0;
    this.allChecks = 0;
    this.memoryLimit = options.memoryLimit ?? 32 * 1024 * 1024;
    this.state = { step: 0, tasks: [], random: 1, log: [], off: {} };
  }

  static async start(lib, definitions, objects, options) {
    const m = new Mission(lib, options);
    m.vm = await lib.QuickJS.create(m.#options());
    const host = m.vm.newFunction("host", m.#host());
    m.vm.setProp(m.vm.global, "host", host);
    host.dispose();
    if (options?.plainFreeze) m.vm.evalCode("globalThis.plainFreeze = true").dispose();
    if (options?.charge ?? globalThis.CHARGE) m.vm.evalCode("globalThis.charge = true").dispose();
    const before = performance.now();
    m.frozen = m.vm.evalCode(lib.guest, "guest").consume((h) => h.toNumber());
    m.freezeMs = performance.now() - before;
    for (const [name, code] of Object.entries(definitions))
      m.vm.evalCode(`__game.define("${name}", function (self) { "use strict"; const { on, log, wait } = self; ${code}\n})`, `${name}.js`).dispose();
    for (const [id, name] of Object.entries(objects)) m.turn(id, "create", name, id);
    return m;
  }

  static async load(lib, save, options) {
    const m = new Mission(lib, options);
    m.state = clone(save.state);
    m.vm = await lib.QuickJS.restore(lib.QuickJS.deserializeSnapshot(save.memory), m.#options());
    m.vm.registerHostCallback("host", m.#host());
    return m;
  }

  save() {
    return { state: clone(this.state), memory: this.vm.snapshotBytes() };
  }

  #options() {
    return {
      wasm: this.lib.wasm,
      memoryLimit: this.memoryLimit,
      interruptHandler: () => {
        this.allChecks++;
        return ++this.checks >= LIMIT;
      },
      wasi: (memory) => ({
        random_get(ptr, length) {
          new Uint8Array(memory.buffer, ptr, length).fill(0x42);
          return 0;
        },
      }),
    };
  }

  #host() {
    const m = this;
    return function (op, text) {
      const t = text.toString();
      const s = m.state;
      if (op.toString() === "random") {
        s.random = (s.random * 48271) % 2147483647;
        return m.vm.newNumber(s.random / 2147483647);
      }
      if (op.toString() === "wait") {
        const [wait, id, steps] = t.split("|");
        s.tasks.push({ wait: Number(wait), id, at: s.step + Math.max(1, Number(steps)) });
      } else s.log.push(`${s.step} ${op.toString()} ${t}`);
      return m.vm.undefined;
    };
  }

  guest(fn, args) {
    const { vm } = this;
    const game = vm.global.getProp("__game");
    const f = game.getProp(fn);
    const handles = args.map((a) => (typeof a === "number" ? vm.newNumber(a) : vm.newString(a)));
    try {
      vm.callFunction(f, vm.undefined, ...handles).dispose();
    } finally {
      for (const h of [...handles, f, game]) h.dispose();
    }
  }

  // One turn of one object's code, with everything that follows from it without waiting
  turn(id, fn, ...args) {
    if (this.state.off[id]) return;
    this.checks = 0;
    let problem = null;
    const attempt = (run) => {
      try {
        run();
        return true;
      } catch (error) {
        problem ??= String(error.message);
        error.dispose?.();
        return false;
      }
    };
    attempt(() => this.guest(fn, args));
    // After a stop the count stays at the limit, so what is still queued ends at its first check
    while (!attempt(() => this.vm.executePendingJobs()));
    if (!problem) return;
    this.state.off[id] = problem;
    this.state.log.push(`${this.state.step} off ${id}|${problem}`);
    this.state.tasks = this.state.tasks.filter((t) => t.id !== id);
    this.checks = 0;
    this.cleanupError = null;
    try {
      this.guest("switchOff", [id]);
    } catch (error) {
      this.cleanupError = String(error.message);
    }
    this.vm.runGC();
  }

  step() {
    this.state.step++;
    const due = this.state.tasks.filter((t) => t.at <= this.state.step);
    this.state.tasks = this.state.tasks.filter((t) => t.at > this.state.step);
    for (const t of due) this.turn(t.id, "resume", t.wait);
  }

  steps(n) {
    for (let i = 0; i < n; i++) this.step();
  }

  dispose() {
    this.vm.dispose();
  }
}
