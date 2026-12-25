/** One line of `claude --output-format stream-json`. */
export type ClaudeEvent = { type: string; [field: string]: unknown };

/** Returns undefined for a line that is no event, such as one that was cut off. */
export function parseEvent(
  line: string,
  reviver?: (key: string, value: unknown) => unknown,
): ClaudeEvent | undefined {
  try {
    const value: unknown = JSON.parse(line, reviver);
    return isEvent(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isEvent(value: unknown): value is ClaudeEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}
