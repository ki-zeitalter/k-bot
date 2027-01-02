import type { LogEntry, LogKind } from "./mission.ts";

export interface LogMeta {
  readonly object?: string;
  readonly line?: number;
}

export interface LogCollector {
  record(step: number, kind: LogKind, text: string, meta?: LogMeta): void;
  drain(): readonly LogEntry[];
}

export function createLogCollector(
  definitionOf: (objectId: string) => string | undefined,
): LogCollector {
  let entries: LogEntry[] = [];
  return {
    record(step, kind, text, meta) {
      const object = meta?.object;
      const definition =
        object !== undefined ? definitionOf(object) : undefined;
      entries.push({
        step,
        kind,
        text,
        ...(object !== undefined ? { object } : {}),
        ...(definition ? { definition } : {}),
        ...(meta?.line !== undefined ? { line: meta.line } : {}),
      });
    },
    drain() {
      const drained = entries;
      entries = [];
      return drained;
    },
  };
}
