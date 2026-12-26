/** Returns undefined for a line that is no event, such as one that was cut off. */
export type ParseEvent<Event> = (
  line: string,
  reviver?: (key: string, value: unknown) => unknown,
) => Event | undefined;

/** A parser for the output of an agent that writes one JSON event per line. */
export function eventParser<Event>(
  isEvent: (value: unknown) => value is Event,
): ParseEvent<Event> {
  return (line, reviver) => {
    try {
      const value: unknown = JSON.parse(line, reviver);
      return isEvent(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };
}
