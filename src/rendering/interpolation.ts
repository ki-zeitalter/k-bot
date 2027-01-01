import type { SimulationState } from "../simulation/index.ts";

/** What Rendering needs to draw a moment between two Simulation Steps. */
export interface Interpolation {
  /** State of the Simulation Step immediately before the one drawn. */
  readonly previous: SimulationState;
  /** Fraction in [0, 1] between `previous` (0) and the state drawn (1). */
  readonly alpha: number;
}
