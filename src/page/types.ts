import type { LogEntry, Mission } from "../simulation/index.ts";

export type PageView = "list" | "loading" | "playing" | "result";

export interface BuiltInMission {
  readonly mission: Mission;
  readonly warnings: readonly LogEntry[];
}
