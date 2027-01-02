import type { SimulationInput } from "../simulation/index.ts";

/** Directions on the screen: x points right, y down. */
const DIRECTIONS = new Map<string, { readonly x: number; readonly y: number }>([
  ["ArrowUp", { x: 0, y: -1 }],
  ["KeyW", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
  ["KeyS", { x: 0, y: 1 }],
  ["ArrowLeft", { x: -1, y: 0 }],
  ["KeyA", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["KeyD", { x: 1, y: 0 }],
]);

const RUN_KEYS = new Set(["ShiftLeft", "ShiftRight"]);
const ONE_SHOT_KEYS = new Set(["Space"]);

export interface KeyboardInput {
  /** What the keys held down right now, and any unused Space press, ask of the Simulation. */
  read(): SimulationInput;
  /** Stops or resumes listening to game keys, dropping any held or queued keys. */
  setEnabled(enabled: boolean): void;
  /** Detaches all event listeners and drops any held or queued keys. */
  dispose(): void;
}

function isUiControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("button, a, input, textarea, select, dialog") !== null
  );
}

/** Shortcuts (macOS drops keyup with Cmd) and keys on UI controls do not steer the android. */
function isIgnoredKey(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey || event.metaKey || event.altKey || isUiControl(event.target)
  );
}

export function createKeyboardInput(
  target: Window,
  onToggleMute?: () => void,
): KeyboardInput {
  const held = new Set<string>();
  const queued = new Set<string>();
  let enabled = true;
  let disposed = false;

  function clear() {
    held.clear();
    queued.clear();
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (disposed || !enabled || isIgnoredKey(event)) return;
    if (event.code === "KeyM") {
      if (!event.repeat) onToggleMute?.();
      return;
    }
    if (ONE_SHOT_KEYS.has(event.code)) {
      if (!event.repeat) queued.add(event.code);
      return;
    }
    if (DIRECTIONS.has(event.code) || RUN_KEYS.has(event.code))
      held.add(event.code);
  }

  function handleKeyUp(event: KeyboardEvent) {
    held.delete(event.code);
  }

  target.addEventListener("keydown", handleKeyDown);
  target.addEventListener("keyup", handleKeyUp);
  // The window gets no keyup while it is not focused, and unused Space presses must not fire on return.
  target.addEventListener("blur", clear);

  return {
    setEnabled(next) {
      if (disposed) return;
      enabled = next;
      clear();
    },
    read() {
      let x = 0;
      let y = 0;
      let run = false;
      for (const code of held) {
        const direction = DIRECTIONS.get(code);
        x += direction?.x ?? 0;
        y += direction?.y ?? 0;
        if (RUN_KEYS.has(code)) run = true;
      }
      const jump = queued.has("Space");
      queued.clear();
      // Two keys for the same direction count once.
      const ground = toGround(Math.sign(x), Math.sign(y));
      return { ...ground, run, jump };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      enabled = false;
      clear();
      target.removeEventListener("keydown", handleKeyDown);
      target.removeEventListener("keyup", handleKeyUp);
      target.removeEventListener("blur", clear);
    },
  };
}

/** Turns a direction on the screen by the 45° that Rendering's camera is turned, so that "up" means up on the screen. */
function toGround(x: number, y: number): { x: number; z: number } {
  return { x: (x + y) * Math.SQRT1_2, z: (y - x) * Math.SQRT1_2 };
}
