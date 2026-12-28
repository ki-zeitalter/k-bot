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

export interface KeyboardInput {
  /** What the keys held down right now, and any unused Space or R press, ask of the Simulation. */
  read(): SimulationInput;
}

export function createKeyboardInput(target: Window): KeyboardInput {
  const held = new Set<string>();
  let jumpQueued = false;
  let resetQueued = false;

  target.addEventListener("keydown", (event) => {
    // Leave browser shortcuts alone. macOS also reports no keyup for keys pressed with Cmd.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Space") {
      if (!event.repeat) jumpQueued = true;
      return;
    }
    if (event.code === "KeyR") {
      if (!event.repeat) resetQueued = true;
      return;
    }
    if (DIRECTIONS.has(event.code)) held.add(event.code);
  });
  target.addEventListener("keyup", (event) => held.delete(event.code));
  // The window gets no keyup while it is not focused, and unused Space or R presses must not fire on return.
  target.addEventListener("blur", () => {
    held.clear();
    jumpQueued = false;
    resetQueued = false;
  });

  return {
    read() {
      let x = 0;
      let z = 0;
      for (const code of held) {
        const direction = DIRECTIONS.get(code);
        x += direction?.x ?? 0;
        z += direction?.z ?? 0;
      }
      const jump = jumpQueued;
      jumpQueued = false;
      const reset = resetQueued;
      resetQueued = false;
      // Two keys for the same direction count once.
      return { x: Math.sign(x), z: Math.sign(z), jump, reset };
    },
  };
}
