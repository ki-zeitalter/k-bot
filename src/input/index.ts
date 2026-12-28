import type { SimulationInput } from "../simulation/index.ts";

const DIRECTIONS = new Map<string, { readonly x: number; readonly z: number }>([
  ["ArrowUp", { x: 0, z: -1 }],
  ["KeyW", { x: 0, z: -1 }],
  ["ArrowDown", { x: 0, z: 1 }],
  ["KeyS", { x: 0, z: 1 }],
  ["ArrowLeft", { x: -1, z: 0 }],
  ["KeyA", { x: -1, z: 0 }],
  ["ArrowRight", { x: 1, z: 0 }],
  ["KeyD", { x: 1, z: 0 }],
]);

const RUN_KEYS = new Set(["ShiftLeft", "ShiftRight"]);
const ONE_SHOT_KEYS = new Set(["Space", "KeyR"]);

export interface KeyboardInput {
  /** What the keys held down right now, and any unused Space or R press, ask of the Simulation. */
  read(): SimulationInput;
}

export function createKeyboardInput(target: Window): KeyboardInput {
  const held = new Set<string>();
  const queued = new Set<string>();

  target.addEventListener("keydown", (event) => {
    // Leave browser shortcuts alone. macOS also reports no keyup for keys pressed with Cmd.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (ONE_SHOT_KEYS.has(event.code)) {
      if (!event.repeat) queued.add(event.code);
      return;
    }
    if (DIRECTIONS.has(event.code) || RUN_KEYS.has(event.code))
      held.add(event.code);
  });
  target.addEventListener("keyup", (event) => held.delete(event.code));
  // The window gets no keyup while it is not focused, and unused Space or R presses must not fire on return.
  target.addEventListener("blur", () => {
    held.clear();
    queued.clear();
  });

  return {
    read() {
      let x = 0;
      let z = 0;
      let run = false;
      for (const code of held) {
        const direction = DIRECTIONS.get(code);
        x += direction?.x ?? 0;
        z += direction?.z ?? 0;
        if (RUN_KEYS.has(code)) run = true;
      }
      const jump = queued.has("Space");
      const reset = queued.has("KeyR");
      queued.clear();
      // Two keys for the same direction count once.
      return { x: Math.sign(x), z: Math.sign(z), run, jump, reset };
    },
  };
}
