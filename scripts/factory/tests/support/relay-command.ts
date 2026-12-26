/**
 * The command that a stand-in for the container runs. The containers of the tests share one machine,
 * so the relay gets a free port instead of a fixed one, accepts calls only from this machine, and
 * uses the stand-in of the Gemini API that FAKE_GEMINI_API names.
 */
export function commandForTests(command: string[]): string[] {
  if (!isRelay(command)) return command;
  // Without any, it must not reach the real one: nothing listens here.
  const api = process.env["FAKE_GEMINI_API"] ?? "http://127.0.0.1:1";
  // Of an option that is given twice, the last value counts.
  return [...command, "--port", "0", "--host", "127.0.0.1", "--api", api];
}

export function isRelay(command: string[]): boolean {
  return command.some((arg) => arg.endsWith("/relay.ts"));
}

export function isAgent(command: string[]): boolean {
  return command.some((arg) => arg.endsWith("/adapter.ts"));
}
